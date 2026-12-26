import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { it, type TestContext } from 'node:test'
import { serve } from '@hono/node-server'
import { chromium, devices, type Page } from 'playwright'
import { expect } from 'playwright/test'
import { PASSWORD, startApp } from './helpers.ts'

/** The day on which startApp's clock stands still. */
const TODAY = '2026-03-01T12:00:00Z'

/** Serves Whenly on a free port and returns a way to open it on a phone of its own. */
async function startPhones(t: TestContext, config?: Parameters<typeof startApp>[1]) {
  const { fetch } = startApp(t, config)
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
  // The next days start with the Start Time of the one before, which can be cleared again.
  const startTime = (day: string) => organizer.getByRole('group', { name: day, exact: true }).getByLabel('Start time')
  await startTime('Sat 14 March').selectOption('19:00')
  await organizer.getByRole('button', { name: 'Sun 15 March', exact: true }).tap()
  await organizer.getByRole('button', { name: 'Next month' }).tap()
  await organizer.getByRole('button', { name: 'Sat 4 April', exact: true }).tap()
  await expect(startTime('Sun 15 March')).toHaveValue('19:00')
  await expect(startTime('Sat 4 April')).toHaveValue('19:00')

  // One list sets the Start Time of every Option, and says when they differ.
  const allTimes = organizer.getByLabel('Same start time for all')
  await expect(allTimes).toHaveValue('19:00')
  await allTimes.selectOption('11:30')
  for (const day of ['Sat 14 March', 'Sun 15 March', 'Sat 4 April']) await expect(startTime(day)).toHaveValue('11:30')
  await startTime('Sat 14 March').selectOption('19:00')
  await expect(allTimes).toHaveValue('different')
  await startTime('Sat 4 April').selectOption('')
  await expect(organizer.getByText('3 options', { exact: true })).toBeVisible()
  await organizer.getByRole('group', { name: 'Sat 14 March', exact: true }).getByLabel('Note').fill('brunch')
  await organizer.getByRole('group', { name: 'Sun 15 March', exact: true }).getByRole('button', { name: 'Remove' }).tap()
  await organizer.getByRole('button', { name: 'Create poll' }).tap()

  // They copy the message for the chat. When the browser refuses, the page shows it instead.
  await organizer.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await organizer.getByRole('button', { name: 'Copy message' }).tap()
  await expect(organizer.getByRole('status')).toHaveText('Message copied.')
  const link = new URL(organizer.url().replace(/\/ready$/, '')).href
  const message = `Winter walk\nWhich days work for you?\n${link}`
  assert.equal(await organizer.evaluate('navigator.clipboard.readText()'), message)
  await organizer.getByRole('link', { name: 'Open the poll' }).tap()
  await expect(organizer.getByRole('heading', { name: 'Winter walk' })).toBeVisible()
  await organizer.evaluate("navigator.clipboard.writeText = () => Promise.reject(new Error('refused')); undefined")
  await organizer.getByRole('button', { name: 'Copy message' }).tap()
  await expect(organizer.getByRole('status')).toContainText('copy it yourself')
  assert.equal(await organizer.locator('#uncopied-message').innerText(), message)

  // A friend votes, and the bands already count along while they answer.
  await friend.goto(new URL(organizer.url()).pathname)
  await answer(friend, 'Sat 14 March, 19:00, brunch', 'Yes')
  await expect(band(friend, 'Sat 14 March')).toContainText('1 of 1')
  await expect(band(friend, 'Sat 14 March')).toContainText('1 yes: You')
  await answer(friend, 'Sat 4 April', 'No')
  await friend.getByLabel('Your name').fill('Kim')
  await expect(band(friend, 'Sat 14 March')).toContainText('1 yes: Kim')
  await friend.getByRole('button', { name: 'Save vote' }).tap()
  await expect(friend.getByText('Your vote is saved, Kim. You can change it here.')).toBeVisible()

  // The friend changes the Vote, which moves the most yeses to the other Option.
  await answer(friend, 'Sat 14 March, 19:00, brunch', 'No')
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

it('creates one Poll when the button is tapped again while it is being saved', { timeout: 60_000 }, async (t) => {
  // Finding the name of the Place takes a moment.
  const newPhone = await startPhones(t, { fetch: () => new Promise((resolve) => setTimeout(() => resolve(new Response()), 1000)) })
  const organizer = await newPhone()
  await organizer.goto('/')
  await organizer.getByLabel('Password').fill(PASSWORD)
  await organizer.getByRole('button', { name: 'Sign in' }).tap()
  await organizer.getByRole('link', { name: 'New poll' }).tap()
  await organizer.getByLabel('Title').fill('Winter walk')
  await organizer.getByLabel('Map link').fill('https://maps.app.goo.gl/abc')
  const pickDays = async () => {
    await organizer.getByRole('button', { name: 'Sat 14 March', exact: true }).tap()
    await organizer.getByRole('button', { name: 'Sun 15 March', exact: true }).tap()
  }
  await pickDays()

  // Playwright's own taps would wait for the next page.
  await organizer.evaluate("const button = document.querySelector('form button.primary'); button.click(); setTimeout(() => button.click(), 300); undefined")
  await expect(organizer.getByRole('heading', { name: 'Your poll is ready' })).toBeVisible()
  await organizer.getByRole('link', { name: 'Go to your polls' }).tap()
  await expect(organizer.getByRole('heading', { name: 'Winter walk' })).toHaveCount(1)

  // Going back to the form doesn't leave the button dead.
  await organizer.goBack()
  await organizer.goBack()
  await organizer.getByLabel('Title').fill('Summer walk')
  await expect(organizer.getByText('Tap the days you want to propose.')).toBeVisible()
  await pickDays()
  await organizer.getByRole('button', { name: 'Create poll' }).tap()
  await expect(organizer.getByRole('heading', { name: 'Your poll is ready' })).toBeVisible()
})
