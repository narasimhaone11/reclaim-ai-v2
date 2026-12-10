# PromptWars × NIAT submission draft

**Project title**

Reclaim AI

**Short description**

Reclaim AI helps people reconnect with lost belongings by comparing lost and found reports, organizing potential matches, and coordinating confidential ownership review and handover.

**Detailed solution**

Owners can report a lost item without a photo. Finders can upload a photo and review editable attributes when Gemini is configured. The app compares available evidence, records why reports may match, and sends notifications. Ownership clues stay restricted. An authorized reviewer approves handover, and the recovery workflow uses a short-lived code and physical confirmations.

**Technology**

React, TypeScript, Vite, Express, Gemini, Firebase Authentication and Cloud Firestore. Vercel Hobby is the prepared deployment target.

**What distinguishes it**

Text-only and image-supported cases use the same matching pipeline. Evidence coverage is tracked separately from match strength. Ownership review follows matching and has its own evidence and authorization checks. The app saves reports independently of the provider outcome.

**Submission links**

Use the published GitHub and Vercel links after verifying them. The Cloud workspace preview is for development review.

## Two-to-three-minute walkthrough

**0:00–0:25**

“Lost-and-found reports are often split across desks, chats and photo galleries. Reclaim AI makes reports searchable and gives the owner and finder a way to confirm the right item.”

**0:25–1:05**

Sign in to the isolated environment with the two authorized test accounts. Report a black pair of boAt Airdopes 141 from the library as the owner. Add a confidential detail and leave the photo empty. As the finder, upload a case photo and review the editable details. Use the genuine Gemini result only if a live key is configured and the call succeeds. Otherwise show the manual fallback.

**1:05–1:45**

Show the persisted investigation, ranked match, evidence coverage and owner notification. Start the claim and show the ownership question before entering the confidential answer. Explain that the finder or authorized reviewer decides whether to approve.

**1:45–2:15**

After approval, show the owner’s recovery code privately and verify it on the finder’s side. Confirm physical receipt as the owner. Show the completed state only after observing the successful handover.

**2:15–2:35**

“Firestore persists reports and the investigation record. Firebase authenticates users. Gemini helps analyze photographs and compare evidence where configured. The frontend and API are prepared for Vercel.” State the current deployment and live-test status aloud.

## LinkedIn draft

We built Reclaim AI for PromptWars × NIAT to make lost-and-found reporting easier to search and safer to act on. The app brings together text-only and photo-supported reports, surfaces evidence behind potential matches, and guides users through confidential ownership review and secure handover. We tested the workflow with isolated Firebase accounts and prepared the app for Vercel. We’re completing the production configuration and security review before sharing a public release.
