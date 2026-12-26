# Whenly

Whenly helps a group of friends find a date. One person proposes dates, everyone else says which ones work.

## Language

**Organizer**:
The one person who runs this Whenly installation and creates and manages every **Poll**.
_Avoid_: Admin, user, owner, host

**Poll**:
A question to a group of friends about when something should happen, made up of two or more **Options**. Anyone who has its link can see it and vote.
_Avoid_: Event, survey, meeting

**Option**:
One proposed day in a **Poll**, with an optional **Start Time** and an optional **Note**. The same day can be proposed more than once if either of them differs.
_Avoid_: Slot, time slot, date (when the **Option** is meant)

**Start Time**:
The time of day at which an **Option** would begin. It says nothing about how long it lasts, and it is the time on the clock wherever people meet.
_Avoid_: Time (alone), hour, duration, end time

**Note**:
Free text on an **Option**, such as "brunch" or "if it stays dry". It is for people to read and carries no meaning for Whenly.
_Avoid_: Time, comment

**Place**:
Where a **Poll** is meant to happen, the same for all its **Options**. It has a name, a link to a map, or both.
_Avoid_: Location, venue, address

**Participant**:
A friend who has voted in a **Poll**, known only by a name that is unique within that **Poll**. The same friend in two **Polls** is two unrelated **Participants**.
_Avoid_: User, account, voter, guest

**Vote**:
All the **Answers** one **Participant** gives in one **Poll**.
_Avoid_: Response, submission; "vote" for a single **Answer**

**Unseen Vote**:
A **Vote** that was cast or changed since the **Organizer** last opened its **Poll**. It is either new or changed, and one that was cast and then changed in that time is new. A **Vote** the **Organizer** casts or changes while signed in is never unseen.
_Avoid_: New vote (when changed ones are included), unread vote, notification

**Answer**:
A **Participant's** yes or no to one **Option**. There is no maybe, and a missing **Answer** is never treated as a no.
_Avoid_: Vote, choice

**Closed Poll**:
A **Poll** that takes no more **Votes** because the **Organizer** has picked its **Final Option**. The **Organizer** can reopen it.
_Avoid_: Finished, expired, archived

**Final Option**:
The **Option** the **Organizer** picked when closing a **Poll**: when it is actually happening.
_Avoid_: Winner, result

**Version**:
The number that says how far Whenly has come, in three parts chosen by who has to notice a change. The last part: something wrong is now right. The middle part: the **Organizer** or a friend can do something new. The first part: someone has to act or relearn.
_Avoid_: Build, revision

**Release**:
A **Version** the **Organizer** has deliberately published, together with the list of what changed since the one before.
_Avoid_: Deployment, update (when the **Release** is meant)
