---
title: "Extension developer policy"
description: "The rules for extensions in the refern directory: public source, OSI licenses, no paid extensions, names and IDs, content, privacy, abandoned extensions, ownership transfer and enforcement."
---

# Extension developer policy

These rules apply to every extension in the
[refern extension directory](https://www.refern.app/extensions) and to each
of its versions. You agree to them in the pull request that lists your
extension. How to submit: [Publish to the extension directory](./publishing.md).

## Source and license

- The source is in a public GitHub repository, under an OSI-approved
  license that GitHub detects.
- The package is built from that source. Minified or bundled code is fine.
  Obfuscated code, or code that the source does not contain, is not.
- You grant refern the right to copy, host and distribute your package, its
  README and your listing images, and to show them in the directory, on
  refern.app and in the app.

## Money

- Extensions are free. refern does not list a paid extension, an extension
  with a trial, or one that locks features behind a payment.
- A funding link (`fundingUrl` in the manifest) is fine.
- An extension that needs a paid account of another service sets `payment`
  to `needs-paid-service`, and its listing shows it.

## Names and IDs

- The ID is under your own name or your organization's, such as
  `yourname.my-extension`. IDs under `refern.` are for refern's own
  extensions.
- A name uses "refern" only as "... for refern" at its end. Do not suggest
  that refern made or endorses your extension.
- Do not copy the name, icon or look of another extension or product. The
  checks refuse an ID or a name one edit away from a listed one.

## What an extension does

- It does what its listing says. Do not hide features.
- It asks only for the permissions it needs, and the pull request template
  lists every host in `permissions.network` and what the extension sends
  there.
- It does not try to get around the sandbox, the permission prompts or
  another extension.
- It sends no data about the user or the library off the device that its
  listing and README do not describe. It never sells data. It does not
  track the user for ads or analytics.
- It keeps keys and tokens in `secret` settings, never in storage or code.

## Content

- An extension for adult content is allowed when its listing text and
  images are safe for work. Its listing shows the badge "Can see items
  marked NSFW" when the manifest sets `includeNsfw`.
- A downloader or importer is allowed when it fetches what the user can
  already see in their own browser session or through an official API.
- An extension that gets around a payment, a login it has no right to, or
  copy protection is not allowed.
- Listing images show the extension in use, are safe for work, and hold no
  ads.
- A rights holder's complaint goes through the report form on the listing.

## Abandoned extensions

- A listing shows "Not updated for 12 months" when the extension has no
  release for 12 months.
- When an extension has had no release and no answer from its owners for 6
  months, another author may ask to take it over. refern opens an issue in
  the original repository and waits 30 days. If no owner answers, the new
  author lists their fork under the same ID, as a new submission (a
  maintainer reviews it), and the listing points at the fork.
- If an owner answers, the extension stays with them.

## Ownership transfer

- To give an extension to someone else, or to move it to another
  repository, open a pull request that changes `repo` or `owners` in
  `entry.json`. A current owner opens it or approves it in a comment.
- A maintainer reviews the change. refern treats a new owner as a new
  submission: the next version passes every check again and a maintainer
  looks at the listing.
- If you think someone took over your GitHub account or your repository,
  report it at once. refern blocks the affected versions first and checks
  after.

## Enforcement

- refern can block an extension (the app turns it off at its next index
  read, at start or within 24 hours) or remove its listing (the ID is never
  listed again). The reason and the date are public in the registry.
- Malicious code, stolen data or a hijacked release: refern blocks the same
  day, then checks. Other reports: refern answers within 7 days.
- To appeal, email refern at the address on the
  [contact page](https://www.refern.app/contact), with the ID and what changed.

refern may change this policy. A change applies to new versions from the
date it is published in this repository.
