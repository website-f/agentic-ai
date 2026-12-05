# IT: what to do for Prima and Microsoft

Fauzan, 29 Nov 2026: "Make sure it department knows what needed to do with prima secure and microsoft intergration",
"Yes intune" and "To laptop". This page is the IT team's checklist. Each part also has a guide card that IT sees in the
guide panel (`packages/core/src/it-microsoft-guide.ts`). Nothing here is done by Prima on its own: IT does each step
in the Microsoft admin centres, and the CEO (owner of the tenant and every system) approves licences and anything that
cannot be undone.

Nobody, IT included, ever asks a person for their password or sign-in code.

## 1. Staff sign in to Prima with Microsoft

Covered in full by `docs/MICROSOFT_SIGN_IN.md`. In short:

1. Two app registrations in Entra (the API and the web app), settings on the server.
2. Link each staff member's Microsoft account to their Prima record by its **object ID** with the audited
   `entra:link` script. Never link by name or email.
3. Each person signs in once and checks their name and post.

## 2. Signed-in computers and the idle lock (inside Prima)

Rule WEB-IDLE-LOCK (Policy, Fauzan 29 Nov 2026, decision card "Remote sign-out and lock"):

- A Prima tab left with no use locks after **60 minutes** for money and HR jobs (group leaders, Finance, HR, company
  heads) and **120 minutes** for everyone else (Fauzan, 1 Dec 2026). The person then signs in again with Microsoft, which asks for the
  password.
- **IT > Signed-in computers** lists the computers each person is signed in on. Anyone can sign out their own from
  another device. The **IT Manager** or the **CEO** can sign out anyone's, with a reason. Only the CEO can sign out a
  group leader's.
- Prima keeps only the browser's label (for example "Windows · Edge") and the times. It keeps no screen, keystrokes,
  IP address or place.

To switch it on:

1. With the CEO's go-ahead, run module `db/modules/web-sessions-v1.sql` with `infra/run-db-migration.sh`, on staging
   first. It is not on the release list.
2. Once every staff browser runs the current Prima, set `WEB_SESSION_REQUIRED=true` on the API. From then on a tab
   that sends no session line is refused.

This signs out **Prima** only. To lock or control the computer itself, use Intune (below).

### Sign-in check: how often Microsoft asks for the password (HR sets it)

Rule SIGNIN-CHECK (Policy). Fauzan, 1 Dec 2026: "authenticator requested once a day or a week"; "let hr set what needed
for each staff"; decision card "HR sets per staff in Prima"; "Let act director and ceo wont need authenticator. Just
done once a month".

- **HR > Lock time and Microsoft sign-in check.** The HR Administrator or the HR Director picks, per office person, the
  idle lock time (30, 60, 120 or 240 minutes) and how often a fresh Microsoft sign-in with the password is needed
  (every day or every week), with a reason. Never their own line. Group leaders see the list.
- Defaults: money and HR jobs every day, everyone else every week. The **CEO** and the **ACT Director** sign in once a
  month; HR cannot change theirs.
- Inside the period, a locked tab opens again by picking the Microsoft account (no password). When the period is up,
  Prima sends the person to Microsoft with "sign in again" (`prompt=login`), and the API reads the sign-in time
  (`auth_time`) from the web app's own ID token (header `x-prima-id-token`, checked for signature, tenant, web app and
  the same account). Entra puts `auth_time` in the ID token only when the website's app registration asks for it:
  Token configuration > Add optional claim > ID > `auth_time`. Without it, every sign-in is sent back to the sign-in
  screen (seen on staging, 3 Dec 2026), so `infra/staging-all-on.sh` leaves `SIGNIN_CHECK` off until
  `ENTRA_AUTH_TIME_CLAIM=yes` is exported.
- **Whether the Authenticator shows** at that sign-in is the tenant's MFA policy (Conditional Access or security
  defaults), kept by IT in Microsoft. Prima only decides how often the fresh sign-in happens.

To switch it on (each step needs the CEO's go-ahead):

1. Run module `db/modules/sign-in-checks-v1.sql` with `infra/run-db-migration.sh`, staging first, after
   `web-sessions-v1`. It is not on the release list. HR can set lines from then on; nothing is enforced yet.
2. Set `SIGNIN_CHECK=on` on the API (Microsoft sign-in must be set up). Every open tab then asks for a fresh Microsoft
   sign-in once, and from then on as each person's period runs out.

## 3. Company PCs and laptops in Microsoft Intune

Microsoft 365 Business Premium includes Intune Plan 1. Check that every staff member who uses a company PC or laptop
has a licence that includes Intune.

**Enrol every company PC and laptop.** A laptop is managed wherever it has internet, office or not.

1. Microsoft Entra admin center > **Mobility (MDM and MAM)** > **Microsoft Intune**. Set automatic enrolment to the
   staff group (**Some**) or **All**, then **Save**.
2. On each company laptop or PC: **Settings > Accounts > Access work or school > Connect**, and sign in with the work
   account. New machines can go through Windows Autopilot instead.
3. Intune admin center > **Devices**. The device should show as **Corporate**. If it shows as personal, change
   **Ownership** to Corporate.
4. In Prima, note on the device's line in **IT > Assets** that it is managed by Intune. Do not add the device a
   second time.

**Remote actions** (Intune admin center > Devices > the device):

| Action | When | Who decides |
| --- | --- | --- |
| Remote lock | Laptop lost or left unattended | IT Manager, reason on an IT ticket |
| Restart | Stuck or needs updates | IT team |
| Retire (removes company data) | Person leaves, laptop returned | IT Manager |
| Wipe (erases everything) | Laptop stolen, not recoverable | **CEO or COO only**, because it cannot be undone |

An action shows **Pending** until the laptop is switched on and online. Close the ticket once Intune shows the action
as complete.

## 4. Seeing and driving a screen: Remote Help

Remote Help is an add-on subscription to Intune (or part of the Intune Suite). It needs a licence for **both** the IT
helper and the staff member being helped.

1. Intune admin center > **Tenant administration** > **Remote Help** > Settings: **Enable Remote Help** = Enabled.
   New licences can take 30 minutes to 8 hours to become active.
2. Give the IT team the built-in **Help Desk Operator** role in Intune, scoped to the staff and device groups.
3. Install the Remote Help app on every company PC and laptop, as a Win32 app from Intune.
4. Start a session from the IT ticket: Intune admin center > **Devices** > the device > **New remote assistance
   session**. Before taking control, confirm with the person on the call.
5. **Nobody at the desk (unattended):** this works only on physical x64 company PCs that are Entra joined. The PC also
   needs the Azure Virtual Desktop agent and its bootloader, the Intune Management Extension, and Remote Desktop
   turned on. It must be switched on and online. The helper needs a custom role that includes
   **Remote Help app - Windows unattended control remote sign-in**.
6. Intune logs every session: who helped whom, on which device and for how long (Tenant administration > Audit logs).
   Put the Prima ticket number in the session note.
7. When someone leaves the IT team, remove their Remote Help role the same day.

**Quick Assist** is free and built into Windows 11. Use it only when Remote Help is not licensed, and only with the
person at the desk accepting the session.

## 5. Telling staff

Company PCs and laptops are company property. Even so, staff are told in the **IT-use policy** that IT may lock,
manage or connect to company devices. They acknowledge the policy in Prima (HR > policies). Add this line to the IT
policy when Intune goes live: "IT may manage, lock, wipe and connect remotely to company computers for support and
security; IT will confirm with you before taking control of your screen, except for unattended maintenance."

## 6. Other Microsoft parts of Prima

- Outlook, Teams and SharePoint connections: `docs/M365_CONNECTIONS.md`. They are off until separately verified.
- Microsoft 365 use board (Connections > Microsoft use): guide cards in `m365-guide-cards.ts`.

## Microsoft's own pages

- Remote Help, deploy: https://learn.microsoft.com/intune/remote-help/deploy
- Remote Help, plan (licences, permissions, unattended): https://learn.microsoft.com/intune/remote-help/plan
- Windows enrolment guide: https://learn.microsoft.com/intune/device-enrollment/windows/guide
- Business Premium device management: https://learn.microsoft.com/microsoft-365/admin/security-and-compliance/m365bp-devices-enrollment
