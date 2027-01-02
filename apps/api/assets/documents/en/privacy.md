---
version: current
title: Privacy policy
description: How {{appName}} collects, uses, shares and deletes your data.
---

## Who we are

{{appName}} is a non-commercial service at {{publicUrl}}. It helps people find the elected offices on their ballot and decide whether to run for one. This policy explains what we collect, why, who receives it, how long we keep it and what you can do about it. You can reach us here:

- Email: {{supportEmail}}
- Postal address: {{postalAddress}}

[Data and credits](/credits) lists the public sources behind the pages.

## What we collect

We collect only what the service needs to work:

- **Email address.** The address that comes with your sign-in method: the one you type for an email code, or the one Apple or Google shares when you sign in with them. Apple may give us a private relay address instead of your real one. An account with a passkey alone has no address unless you add one.
- **Profile.** Your handle, name, bio, link and profile photo.
- **Sign-in methods and sessions.** Which sign-in methods your account uses. Session tokens are kept only as hashes, never in readable form. On Android phones that support it, also the public half of a key that signs you in again on a new phone.
- **Passkeys.** If you sign in with a passkey: its public half, where it is kept (for example Apple, Google or a password manager), whether it can open private chats, when it was made and when it was last used. The secret half never reaches us. A passkey you remove is kept for 30 days, so that we can tell a device that it no longer works and so that it can still open the copy of your private chats as it was until then.
- **Age record.** How your age was checked and when, and, when your device's app store gave an age signal, the result and where it came from. We never ask for your birth date and never store the raw age signal.
- **State or territory.** While the rules for sign-up differ between states, we ask which state or territory you live in. We use the answer once, to check those rules, and do not store it.
- **Agreements.** Which versions of these documents you agreed to and when.
- **Issue picks.** The issues you choose in sign-up, in Explore or in settings. They help choose which offices and campaigns come first in Explore, and which votes you are told about.
- **Districts and location precision.** The districts you live in and how precisely you set your location. If you let the app use your device's location, it is used once to find your districts and then discarded. If you type an address, the text is sent to Geoapify for suggestions and to the US Census Geocoder to find your districts, with no identifier attached, and it is not stored.
- **Location without an account.** If you share your device's location without an account, your device rounds it to about a kilometer before it sends it. We use it once, to find the ZIP code near you, and do not store it. We use a ZIP code you type to show its offices and do not store it either.
- **Your activity.** Follows, bookmarks, accounts you block and the offices you say you are running for ("Running"); reports you file; offers to help a candidate; and the posts, comments, likes and reposts you made while the service had them.
- **Earlier posts.** The service no longer has posts, comments, likes and reposts, and takes no new ones. Those you made before are shown to no one else, except that the author of a post can still see its comments in an older version of the app. They are in your data export and are deleted with your account.
- **Having one of them deleted sooner.** To have a post, a repost or a comment of yours deleted, write to {{supportEmail}} from the email address on your account. Tell us which one: its id or its link, or its date and its words. Your data export lists them. We keep one that was reported, or that we were asked to remove, until that is decided, and one the law requires us to preserve for as long as it does.
- **Claims of a candidate page.** If you ask to claim a candidate's page: what you send as evidence, the campaign website and the address you write from. If the claim is approved, the photo and the replies you add to that page.
- **Requests from people without an account.** The name, contact details and statement sent with a removal, correction or intimate-image request.
- **Private chats.** Who you have a private chat with, when it began, when messages were sent and up to which one you have read. The messages themselves reach us encrypted, and we cannot read them.
- **Devices for private chats.** For each phone or browser you use for them: whether it is an iPhone, an Android phone or a browser, when it was added, the day it was last used, and its public keys. The private keys of your devices stay on them.
- **Discussions and groups.** Which discussions of offices and candidates and which groups you are or were in, when and how you came in and left, your role in a group, how far you have read and whether you muted it; the messages, photos, videos and files you send there; and group invitations you send and receive. Following an office or a candidate also adds you to its discussion.
- **Settings.** Your notification and email settings, message settings and similar choices.
- **Device details.** Push notification tokens and your device's time zone, so reminders arrive at the right local time.
- **Export files.** The file made when you ask to export your data.
- **A product event log.** Records of steps such as finishing sign-up, used to see where the app is hard to use.
- **Error reports.** Reports of app crashes and errors, which carry no user id.
- **Network address.** We use your network address only to limit abuse, and we store it only as a keyed hash that changes every day. Our hosting company's request logs hold the address itself, as described below.

## What is public and what is never public

Public: your handle, name, bio, link and profile photo; the people and accounts you follow; the offices you are running for, when you choose to make them public; and, if you have claimed a candidate page, your replies on it.

A discussion has no list of its members and no count. Nobody is told that you are in it, came or left. Once you write in it, any signed-in member who is in it can see your message with your handle, name and profile photo. The people in a group see who else is in it.

Never public: your issue picks, your location and districts, offices you are running for privately, your bookmarks, the offices you follow and your email address.

## How we use data

We use data to run the service: to show you the offices and people on your ballot, to deliver messages and reminders, to keep the service safe and to fix problems.

- Your data is never sold.
- It is never used for advertising.
- There is no tracking: the app contains no third-party analytics, advertising or tracking tools.
- Our models never infer your race, religion, health, income or political party.

## Public records we show

{{appName}} shows public records about elected offices and about the people who hold them or run for them: candidate filings, election results, votes and other official acts, and campaign finance filings. They come from government sources and public datasets.

- Campaign finance filings name individual donors. Our data jobs read the filings to add up totals, and sort contributions by the employer and occupation each donor reported. We never show or list an individual donor's name, and we show no amount or count for fewer than five individuals.
- Some pages show a short summary of a person's record on an issue. An AI model wrote it from the votes, bills and statements it cites, and it is marked as written by AI.
- If a vote, an amount or a label is wrong, officials, candidates and political committees can ask for a correction or a removal on the [Support](/support) page.

## Who receives data

These are the only outside parties that receive data from the service, what they receive and why:

- **Railway** hosts the service: the database, stored files, service logs and platform request logs. The request logs may hold network addresses, the browser or app version, the paths of requests (including a private calendar feed address) and search text. Railway keeps our service logs for 30 days. Railway keeps its platform request logs for 30 days.
- **Tigris**, Railway's file store, holds uploaded and processed files and sees your device's network address when your device uploads a file or loads one from a file link.
- **Resend** delivers our email, so it receives your email address and the content of each email we send you, such as sign-in codes and notices. It keeps them for 30 days.
- **Geoapify** receives the address text you type, to suggest addresses, with no identifier. The request comes from our server, so Geoapify does not see your network address. It generally keeps a request for up to 24 hours.
- **The US Census Geocoder** receives an address you type, to find your districts, with no identifier.
- **Anthropic** provides the AI model we use, for two jobs. First, it screens bios that our keyword filter holds, that someone reports or that come from an account less than 7 days old, and smaller copies of some profile photos and candidate page photos our automatic check is unsure about. When someone reports a comment on an earlier post, in an older version of the app, it gets that comment and the caption of the post. We ask for no separate permission for this. No handle, user id, email or other identifier is attached, and messages in chats are never sent. Second, our data jobs send it public records, with no information about any user: government web pages, documents, bills and meeting minutes; pages that officials, candidates and their campaigns publish; the votes, bills, official acts and statements on a person's public record; and the employer, occupation and organization names written in campaign finance filings, without the donor's name, address or amount. It extracts facts about offices, sorts donations by industry and summarizes public records. Anthropic deletes what we send, and its answers, within 30 days. It may keep content its safety systems flag for up to 2 years, and safety scores for up to 7 years. Its terms do not let it train its models on this content.
- **The Expo push service**, **Apple's push service** and **Google's push service** deliver notifications to your device. They receive your push token and the notification text. For groups and discussions that includes message previews unless you switch previews off. For a private chat it says only that there is a new message, without a name or a word of it. When your phone registers for notifications, it also sends the Expo push service the app's id and a random identifier kept on your phone, and that service sees your device's network address.
- **Apple and Google sign-in** handle the sign-in itself when you choose them. If you sign in with Apple, we keep Apple's refresh token, encrypted, so that we can revoke it when you delete your account.
- **Google's device backup**, on Android phones that support it, can keep a random sign-in key, encrypted, so that you stay signed in when you move to a new phone. The key carries no email, handle or account id. We accept a new key only in the first 24 hours of a session. We keep only its public half, until the session that made it ends. After that the key no longer works.
- **OpenFreeMap**, through **Cloudflare**, serves the map. Your device fetches the map directly, so they receive your device's network address and the map area you view. OpenFreeMap's normal logs hold neither; a failed request may be logged with both. It deletes these logs after 7 days, and keeps logs of an incident for at most 30 days.
- **Expo's update service** hears from your phone when the app checks for an update. It receives your device's network address, platform and app version, a random identifier made for each install of the app, the ids of the update in use, of the one built into the app and of any that recently failed to start and, after a crash, up to 1,024 characters of the last error. Expo keeps this for the period Expo's terms set.
- **GitHub** runs our code checks and data jobs. It receives pseudonymous files for training the models that rank feeds and searches, searches that were typed at least five times, and exports of reports about wrong data, all without a user id. Its machines also process the public filings we read.
- **The app stores** supply the age signal for your account, through your phone; they receive nothing from us.
- **NCMEC** and **law enforcement** receive reports where the law requires it, such as reports of child sexual abuse material.

## Private chats

A private chat is a chat between two people. It is end-to-end encrypted: your device encrypts each message before it leaves, and only the devices of the two people can open it. We cannot read it, and neither can our admins or the companies that host our service.

What we can see: that the two of you have a chat, when messages are sent and read, about how large they are, and which of your devices they go to. We need this to deliver them. We do not store beside a message who sent it, but our server knows it at the moment it takes the message in.

A message waits on our servers, encrypted, until each of the devices it is for has fetched it, and for 60 days at most. While a request waits for an answer, its messages stay until it is answered, and for at most 30 days after it began. After that we keep that there was a message, and when. The message itself is then only in the encrypted copies described below.

Your chats are kept on your devices. Once you have a passkey for your private chats, we also keep an encrypted copy of them on our servers, so that they are there on a new device too. Only those passkeys and your own devices can open it, and we cannot. We can see how large it is, how many parts it has, when each part changes and which of your devices changed it. If you lose those passkeys and all of your devices, we cannot bring your private chats back: signing in another way brings back your account, not the chats. After you log out, your private chats stay on that device, encrypted, until you remove them. If you delete your account, they also go from every device that is logged in to it.

In a browser, the program that encrypts and decrypts comes from our servers each time you open the page. There, the protection also depends on us sending you the right one.

In a private chat you report the person, not a single message: from the menu of the chat. We then learn which account it is about and that you reported it, never what was written, and the person is blocked for you. Private messages are never sent to the AI service and never used for ranking or training. We could not do either.

The person you write to can keep, copy or show what you wrote. Encryption does not change that.

So that nobody, not even we, can swap the keys of an account without leaving a trace, each change to your devices for private chats is written into a log that only grows. The log names nobody: it holds a code made from your account and one made from each handle you have had, and nobody can work out from a code whose it is without a key that we hold.

## Messages in discussions and groups

Messages, photos, videos and files in discussions and groups are **not** end-to-end encrypted. They are stored on our servers so they can be shown to the people in the chat, and our servers can read them. Word lists on our own servers check each message in a discussion. One that is held, by a word list or because it was reported, is seen by its author alone until an admin has looked at it. A photo, video or file is checked on our own servers too, before anybody else can see it, and is not shown when the check refuses it. For a file, the check looks at what kind of file it is and refuses the kinds of content we do not accept, such as macros. It does not tell whether a file is safe to open, so open one only from somebody you trust. An admin reads messages only when one is held, when a member reports a message or a chat, or when a legal duty makes us keep it, and each time is logged. For a reported message, the admin sees up to 10 messages before it and 10 after it. For a reported chat, the admin sees its latest 20 messages. The name and the members of a group are open to admins while a report on it or on a message in it is undecided and for 30 days after the decision, while a message in it is held, and while a legal duty makes us keep something of it. We never tell anybody who reported them. Messages are never sent to the AI service and never used for ranking or training. A removed message is kept for 14 days and then deleted. If the message was reported, it stays until 30 days after the report is decided. If the chat was reported about child safety, a removed message whose photo, video or file is part of that report can stay for up to 30 days after it was removed.

## What admins can see

A small number of admins run the service. They can see account email addresses, which ways to sign in an account has, how many and when the newest was added, whether an account is suspended and why, the reports filed and the content reported, with a reported profile as it was then, moderation scores and records, claims of candidate pages, reports about wrong data, removal requests and copyright notices. They cannot read private chats, with or without a report. They see a message in a discussion or group, or the name and members of a group, only as described above. They see the product event log, feed activity and search queries only as totals. Admins cannot see your issue picks, your districts, your bookmarks, offices you are running for privately or the offices you follow.

## Search engines

Search engines index our pages about offices, officials, candidates, political committees and public records. Account pages are not indexed. The page of an earlier post says only that it is not available, and is not indexed either.

## How long we keep data

Our cleanup runs every hour for some kinds of data and every night for the rest, so something can stay for up to 2 days after its period ends. The public files our data jobs use are cleaned up once a week, so they can stay for up to 8 days after theirs. Once a week we also look for original uploads and chat files that were left behind, and delete those older than 48 hours. "Until deletion" means until you delete your account.

### Your account

- Email address: until deletion.
- Handle, name, bio, link and profile photo: until you change them, or until deletion. A copy taken when somebody reports your profile can stay longer, as described below. A handle you give up is held, as a keyed hash, for 90 days so nobody else can take it at once. A sign-up you never finish is deleted after 24 hours.
- Sign-in methods: until deletion.
- Apple's refresh token: until deletion, or until Apple tells us it has ended.
- Session tokens: 90 days after you last use them, and never longer than 1 year.
- The public half of an Android sign-in key: until the session that made it ends.
- Sign-in codes and other one-time sign-in tokens: 1 day.
- Age record: until deletion.
- Agreements: until deletion.
- Settings: until deletion.
- Private calendar feed address: until you change it or switch off the feed.
- Push tokens and time zone: 180 days after we last saw the phone. Delivery receipts: 48 hours.
- Suspension status and reason: until deletion.
- Keyed hashes of a suspended identity: permanently, or 1 year for an account closed because its owner was under 18. Those of an account deleted while under a legal hold: permanently.
- Keyed hash of a deleted account's handle: 90 days.

### Your choices and activity

- Issue picks: until you change them, or until deletion.
- Feed weights, which ranked your feed: until deletion. They fade by 2% a day, and nothing adds to them.
- Districts and how precisely you set your location: until you change them, or until deletion.
- Exact location and typed addresses: not stored.
- The map area you view: not stored by us.
- Bookmarks: until you remove them, or until deletion.
- Private runs, their progress and ballot line: until deletion. A run you end stays in your history.
- Public runs: until deletion. Others stop seeing one 14 days after the filing deadline if no filing is linked to it.
- Follows of accounts and candidates: until you unfollow, or until deletion.
- Follows of offices: until you unfollow, or until deletion.
- Discussions you are in: until you choose Leave chat, or until deletion. Unfollowing does not take you out of a discussion. That you left one is kept until deletion, so that a later follow does not add you again.
- A discussion you are still to be added to after a follow: 7 days at most.
- Groups you are in: until you leave or are removed, and for 1 year after that, or until deletion.
- Group invitations: open for 30 days, then deleted 30 days after they end, or at deletion.
- Limits placed on you in a chat: 1 year after they are lifted or run out, or until deletion.
- Accounts you block: until you unblock them, or until either account is deleted.
- Likes: until the post is deleted, or until deletion.

### Posts, photos and messages

- Posts and reposts: until deletion. When a moderator removes a post, its text stays hidden until deletion, and its photos and videos stay for 30 days so that a mistake can be undone.
- Link-preview images: 30 days, then up to 7 days in the holding area described below.
- Original uploads: until they are processed, 24 hours if they are never used, and as long as an item is held for review. They then stay for up to 7 days in the holding area. Two kinds never enter it: an upload refused because it matches an image removed after an intimate-image request is deleted at once, and the original of a photo, video or file blocked in a message is deleted after 24 hours.
- Image checks (scores and content hashes): as long as the photo or video.
- Comments: until the post is deleted, or until deletion. A comment a moderator removes stays hidden, and can be restored for 30 days.
- A post, a repost or a comment that you ask us at {{supportEmail}} to delete: until we have deleted it.
- Private chats, encrypted: each message until every device it is for has fetched it, and for 60 days at most. The messages of a request that waits: until it is answered, and for at most 30 days after it began. That there was a message, and when: until either account is deleted. A request that nobody answers: 30 days.
- Devices for private chats: until deletion, also those you have removed.
- The encrypted copy of your private chats: until deletion. If you start over, remove your last passkey, or we have to restore our database from a backup, the old copy stays for 30 days at most. A passkey you remove can open the copy as it was until then for 30 days; a device you remove gets nothing more from it. What you delete in a chat leaves your copy when one of your devices next updates it. What you take back for both of you leaves the other person's copy when one of their devices next updates it.
- The key log of private chats: what stands under your account and your handles, until deletion. The codes made from them stay for good, each with a mark for every change and when it was made, because taking one out would look the same as tampering. The log's working pages, which hold your account number and your handle, encrypted: 35 days, or longer if our backup of the log is late. Its newest page always stays until there is a newer one.
- Messages you write in discussions and groups: until you or an admin of the group deletes them, or until deletion. Leaving a chat does not delete them. Removed content is cleared after 14 days, or 30 days after the decision if the message was reported. A message whose photo, video or file is part of a report about child safety on the whole chat is cleared at most 30 days after it was removed. A photo, video or file with a message goes at the same time, with no copy in the holding area. A blocked one is deleted after 24 hours. An empty place stays where the message was. A group that nobody is in any more is deleted after 30 days, with everything in it.

### Reports, claims and safety

- Copies of messages from discussions and groups taken for a report: 90 days after the decision. There are none from private chats.
- A copy of your profile, taken when somebody reports it: 90 days after the decision, or until deletion. It holds your handle, name, bio and link and which photo you had, as the person who reported you saw them. If you change or remove that photo, we keep the photo itself until every report that shows it is decided and up to a day longer. It then stays for up to 7 days in the holding area described below.
- Reports you file: 1 year after the decision.
- Moderation flags and automatic verdicts: 1 year after they are resolved, or 90 days when the check released the item.
- Offers to help a candidate: until either account is deleted.
- Claims of a candidate page, with the evidence, website and address: until deletion.
- Photos for a candidate page: until they are replaced, the claim is withdrawn or, for a photo you uploaded, until deletion.
- The log of merged and split candidate records: permanently. It holds no user data.
- Reports about wrong office facts, which older versions of the app could send: 1 year after the decision.

### Running the service

- Notifications: 180 days.
- Prepared feeds: 24 hours.
- What you saw and did in the feed: 180 days after the end of the month it was recorded in.
- The list of items already shown to you: 30 days.
- Items you hid while the app had a feed: until deletion.
- The numbers used to rank items: 180 days after the end of the month they were recorded in.
- Suggestions of accounts and offices to follow: until deletion. No new ones are made.
- Search queries: 90 days, with no user id.
- The product event log: 180 days after the end of the month it was recorded in.
- Error reports: 14 days, with no user id.
- Hashed network addresses: about 2 days for abuse limits, and until the decision for a report.
- Platform request logs: 30 days. We cannot delete lines from them sooner.
- Service logs: 30 days. They can hold an account id, and we cannot delete lines from them sooner.
- Material under a legal hold: 365 days, then destroyed, or sooner if law enforcement asks us to destroy it.
- Removal, correction and intimate-image requests: the name, contact details and statement are cleared 1 year after the decision. The rest of the request is kept as a log.
- Copyright notices upheld against your account: until deletion.
- The log of what admins do: permanently.
- The record of what AI screening costs: 24 months, with no user id.
- Export files: 24 hours. The record of an export request: 30 days.
- Photos and videos removed by a moderator or by our cleanup are kept for 7 days in a holding area that nobody can view, then deleted. Photos and videos we remove after an intimate-image request or for a legal reason, and an upload we refuse because it matches an image removed after an intimate-image request, are deleted at once, with no copy in the holding area. A photo, video or file our checks block in a message is deleted after 24 hours, and one in a discussion or group goes when its message is cleared, both with no copy in the holding area.
- Database backups last up to 27 days. We also make a copy of the database each day and keep the last 14.
- A keyed hash of a deleted account's id stays in our restore log for 35 days.
- When a session ends, a hash of it stays in our restore log for 28 days, so that restoring a backup cannot sign a device in again.
- Each change to the list of devices for your private chats stays in our restore log, encrypted, for 28 days, so that restoring a backup cannot bring back a device you took off.
- Training files: rewritten every week, with no user id.
- Trained models: permanently. They hold no user data.
- The register of models: permanently. A retired model's file is cleared from it after 90 days.
- Candidate lists as officials published them: 400 days for the copies our data jobs download. Lists we saved by hand, and some we collected through a web browser, stay permanently. All of them are in private storage. They can hold a candidate's home address, which we never show.
- Reports about a wrong vote, amount or label: 1 year after the decision.
- Items hidden during a dispute, and corrections we apply: 1 year after they end.
- Replies on a claimed candidate page: until you delete them, the claim ends, or deletion.
- The list of places where voting records are switched on: permanently. It holds no user data.
- If we email officials or committees about their record, the log of those notices: permanently. The addresses: 90 days.
- Original federal campaign finance filings, which name donors: until the job that reads them ends. One that a stopped job leaves behind is deleted after 7 days, unless it still has to be read.
- Files that public agencies publish in bulk, some of which name donors, such as state campaign finance records: the two newest copies of each file, in private storage. A file for a past year is no longer replaced, so its last copies stay permanently. So do files we saved by hand, and some we collected through a web browser.
- The transactions behind a federal campaign finance figure we show: in private storage while that figure is in use. Saved committee pages: 400 days after we last relied on them. Working files made from state records, without individual donors' names, can stay permanently.
- Samples we keep to check how donations were sorted by industry: 400 days, in private storage. They hold employer, occupation and organization names, never an individual donor's name, address or amount.
- Public pay registers, which say what offices pay: the file for each year stays permanently, in private storage. A register with no yearly file is replaced by its newer copy. A pay survey we read as a single document stays for 400 days after we last used it. We take positions and amounts from them, never a person's name.
- On your device: your sign-in session (a cookie on the web), your theme, notices you dismissed, the emojis you used last, text you have written and not yet posted or sent (up to 30 days), in a browser with private chats a code for your list of devices, so that we can tell you if your private chats were started fresh, on phones the form details you asked the app to remember, on Android the sign-in key for a new phone, and, for 180 days, a mark that you have signed in there with your email address, so that nobody else can use up your sign-in codes. Logging out clears all of these but the theme, the dismissed notices and that mark.
- Calendar events you add from the app on Android: the app keeps each event's id, date and title on your phone, so that it can update the event, until you withdraw from that run or remove the app. Logging out does not clear them.
- The random identifiers that our update and notification services use, kept on your phone: until you remove the app. An iPhone can keep the notification identifier after that, and a phone's backup can keep the update identifier. Logging out does not clear them.

## Deleting your account

You can delete your account in settings, on your phone or on the web. [Delete your account](/delete-account) explains the steps. Deletion finishes within 24 hours and cannot be undone. Only what is listed here stays longer. On our servers each of your private chats is deleted for both of you. What the other person's devices and their encrypted copy already hold stays there. If you signed in with Apple, we revoke the app's access to your Apple account.

A few things are kept after deletion:

- Material under a legal hold, until the hold ends.
- Reports you made, with your account unlinked from them.
- Content of yours that is under an open report, until the report is decided, and for at most 30 days. Your handle and name stay with it if the report is about your profile or an office you say you are running for. If it is about your profile, so does the copy taken for the report, with its photo. The rest of your account does not wait for it.
- If an open report is about child safety, also your email address, handle, sign-in identifiers and the original files it concerns, for the same time, so that a report to NCMEC can say whose account it was.
- An empty place where each message was that you wrote in a discussion or a group, without your name and without a word of it.
- Copies of messages taken when a message in a discussion or group, or a group, was reported, until 90 days after the report is decided.
- Moderation records of decisions about your content or your account.
- Keyed hashes of the identity of an account that was suspended or is under a legal hold, so it cannot sign up again.
- Database backups last up to 27 days, and a copy of your account stays in them until then.
- A keyed hash of a deleted account's id stays in our restore log for 35 days, so that restoring a backup cannot bring the account back.
- The codes in the key log of private chats, one made from your account and one from each handle you have had, with a mark for every change and when it was made. Without a key that we hold, nothing in them leads to you.
- The hashes of your ended sessions and the encrypted changes to the list of devices for your private chats stay in our restore log for 28 days.
- When you delete your account, your photos and videos are deleted at once, with no copy in the holding area. A copy already there, because a moderator or our cleanup removed the item earlier, is deleted within 7 days.

## Exporting your data

You can export your data in settings, once a day. The export holds your profile, settings, agreements, age record, issue picks, districts, follows, bookmarks, the offices you are running for, posts, comments, likes, accounts you blocked, the discussions and groups you are or were in and what you wrote there, without the name of a group you are no longer in, the reports you filed, and your claims, help offers and replies. When the file is ready, the app gives you a download link that lasts 5 minutes. The file is deleted 24 hours after it is ready. We never email it. We cannot read your private chats, so they are not in this file.

## Adults only

{{appName}} is for people aged 18 and over. When you sign up in the phone app, we check the age signal from your device's app store. Where the store gives no signal, and on the web, we record that no check was made. We never ask for your date of birth. If we learn that an account belongs to someone under 18, we suspend it and delete it. If the person is under 13, we delete the account promptly, with any content that is under an open report.

## Your choices

- Turn "Learn from my earlier activity" on or off. While it is off, nothing recorded under your account trains our models.
- Choose which notifications and emails you receive.
- Hide message previews in notifications.
- Choose whether reminders name the office you are running for.
- Remove your location and districts.
- Change or switch off your private calendar feed.
- Unsubscribe from reminder emails with the link in each one.

## How we protect data

All traffic uses HTTPS. Private chats are end-to-end encrypted as well. Groups and discussions are not. Session tokens and sign-in codes are stored only as hashes, and Apple's refresh token is encrypted. Uploaded photos and videos are re-encoded, without their location or other hidden details, before anyone else can see them. The copy of the database we make each day is encrypted and kept apart from the service. Each part of the service holds only the keys it needs, and our logs leave out email addresses, locations, addresses, message text and search text.

## Do-not-track signals

Do-not-track signals change nothing here, because nothing is tracked.

## Changes to this policy

We may change this policy. If a change would do something new with information we already have about you, the app asks you first. Any other change applies from the effective date at the top of this page.

## Reviewing and correcting your data

You can see and correct your profile and settings in the app at any time. You can download the data listed under "Exporting your data". For anything else, see [Support](/support). You can also email {{supportEmail}}.

## Your state privacy rights

Depending on where you live, you may have the right to know what data we hold about you, to correct it, to delete it and to receive a copy you can take elsewhere. You can correct your profile and settings, delete your account and export your data in settings, from a signed-in account. To make any other request, write from the address on your account to:

- Email: {{supportEmail}}

We answer within 45 days.
