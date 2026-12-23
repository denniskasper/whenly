import type { AddressInfo } from 'node:net'
import { it, type TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import { chromium, devices, type Page } from 'playwright'
import { expect } from 'playwright/test'
import { PASSWORD, startApp } from './helpers.ts'

/** The day on which startApp's clock stands still. */
const TODAY = '2026-03-01T12:00:00Z'

/** Serves Whenly on a free port and returns a way to open it on a phone of its own. */
async function startPhones(t: TestContext) {
  const { fetch } = startApp(t)
  const server = serve({ fetch, hostname: '127.0.0.1', port: 0 })
  t.after(() => server.close())
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve))
  // Browsers accept the cookies without HTTPS only on localhost.
  const baseURL = `http://localhost:${(server.address() as AddressInfo).port}`

  const browser = await chromium.launch()
  t.after(() => browser.close())
  return async (): Promise<Page> => {
    const context = await browser.newContext({ ...devices['Pixel 7'], baseURL, timezoneId: 'Europe/Berlin' })
    context.setDefaultTimeout(10_000)
    const page = await context.newPage()
    await page.clock.setFixedTime(TODAY)
    return page
  }
}

/** The band of an Option on the Poll page. */
function band(page: Page, day: string) {
  return page.locator('section.option').filter({ has: page.getByRole('heading', { name: day, exact: true }) })
}

async function answer(page: Page, option: string, text: 'Yes' | 'No') {
  await page.getByRole('group', { name: option, exact: true }).getByRole('radio', { name: text, exact: true }).tap()
}

it('takes a Poll from the calendar to its Final Option on phones', { timeout: 60_000 }, async (t) => {
  const newPhone = await startPhones(t)
  const organizer = await newPhone()
  const friend = await newPhone()

  // The Organizer creates a Poll with the calendar.
  await organizer.goto('/')
  await organizer.getByLabel('Password').fill(PASSWORD)
  await organizer.getByRole('button', { name: 'Sign in' }).tap()
  await organizer.getByRole('link', { name: 'New poll' }).tap()
  await organizer.getByLabel('Title').fill('Winter walk')
  await organizer.getByRole('button', { name: 'Sat 14 March', exact: true }).tap()
  await organizer.getByRole('button', { name: 'Sun 15 March', exact: true }).tap()
  await organizer.getByRole('button', { name: 'Next month' }).tap()
  await organizer.getByRole('button', { name: 'Sat 4 April', exact: true }).tap()
  await expect(organizer.getByText('3 options', { exact: true })).toBeVisible()
  await organizer.getByRole('group', { name: 'Sat 14 March', exact: true }).getByLabel('Note').fill('brunch')
  await organizer.getByRole('group', { name: 'Sun 15 March', exact: true }).getByRole('button', { name: 'Remove' }).tap()
  await organizer.getByRole('button', { name: 'Create poll' }).tap()
  await organizer.getByRole('link', { name: 'Open the poll' }).tap()
  await expect(organizer.getByRole('heading', { name: 'Winter walk' })).toBeVisible()

  // A friend votes, and the bands already count along while they answer.
  await friend.goto(new URL(organizer.url()).pathname)
  await answer(friend, 'Sat 14 March, brunch', 'Yes')
  await expect(band(friend, 'Sat 14 March')).toContainText('1 of 1')
  await expect(band(friend, 'Sat 14 March')).toContainText('1 yes: You')
  await answer(friend, 'Sat 4 April', 'No')
  await friend.getByLabel('Your name').fill('Kim')
  await expect(band(friend, 'Sat 14 March')).toContainText('1 yes: Kim')
  await friend.getByRole('button', { name: 'Save vote' }).tap()
  await expect(friend.getByText('Your vote is saved, Kim. You can change it here.')).toBeVisible()

  // The friend changes the Vote, which moves the most yeses to the other Option.
  await answer(friend, 'Sat 14 March, brunch', 'No')
  await answer(friend, 'Sat 4 April', 'Yes')
  // The page already looks saved, so wait for the one that comes back from the server.
  const saved = friend.waitForEvent('load')
  await friend.getByRole('button', { name: 'Save changes' }).tap()
  await saved
  await expect(friend.getByText('Your vote is saved, Kim.')).toBeVisible()
  await expect(band(friend, 'Sat 14 March')).toContainText('1 no: Kim')
  await expect(band(friend, 'Sat 4 April')).toContainText('1 yes: Kim')
  await expect(band(friend, 'Sat 4 April')).toContainText('Most yeses so far')

  // The Organizer closes the Poll, and the friend sees when it's happening.
  await organizer.reload()
  await organizer.getByRole('link', { name: 'Close poll' }).tap()
  await organizer.getByRole('button', { name: 'Choose this option: Sat 4 April' }).tap()
  await expect(organizer.getByRole('button', { name: 'Reopen poll' })).toBeVisible()
  await friend.reload()
  await expect(friend.locator('.final')).toContainText('Sat 4 April')
  await expect(friend.getByRole('button', { name: /^Save/ })).toHaveCount(0)
})
