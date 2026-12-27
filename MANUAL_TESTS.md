# NovaArc — Manual Test Scenarios

**Production URL:** `https://<your-app-url>`  
**Last updated:** June 2, 2026  
**DB:** D1 `novaarc` · **Storage:** R2 `novaarc-assets` · **KV:** `SESSIONS`

---

## How to use this file

For each test:
- ✅ = Pass
- ❌ = Fail (note the error)
- ⏭ = Skipped

Seed a superadmin first: `POST /api/internal/seed-superadmin` with the `INTERNAL_TOKEN` bearer token (sets up admin account from env vars).

---

## Phase 1 — Authentication

### T1.1 Sign Up
1. Go to `/signup`
2. Enter a new email + password (≥ 8 chars) + display name
3. Submit
- [ ] Redirected to `/` (dashboard)
- [ ] User appears in admin `/admin/users`
- [ ] Session cookie is set

### T1.2 Login
1. Go to `/login`
2. Enter valid credentials
- [ ] Redirected to `/` on success
- [ ] Invalid password shows error message
- [ ] Non-existent email shows error message

### T1.3 Logout
1. While logged in, trigger logout (header menu)
- [ ] Redirected to `/login`
- [ ] Session cookie cleared
- [ ] Subsequent `/` redirects to `/login`

### T1.4 Forgot Password
1. Go to `/forgot-password`
2. Enter registered email
- [ ] Success message shown
- [ ] (If email is wired) reset link arrives

### T1.5 Reset Password
1. Use a valid reset token URL `/reset-password?token=...`
- [ ] New password accepted
- [ ] Old password no longer works
- [ ] Invalid/expired token shows error

### T1.6 Auth Guard
1. Open incognito, visit `/projects`
- [ ] Redirected to `/login`

---

## Phase 2 — Projects (Core)

### T2.1 Create Project
1. Log in → click "New Project" at `/projects/new`
2. Fill in name + optional description
- [ ] Project appears in `/projects`
- [ ] Project card shows name + creation date

### T2.2 Project List Views
1. Visit `/projects` (all)
2. Visit `/projects/recent`
3. Visit `/projects/starred`
4. Visit `/projects/shared`
- [ ] Each view loads without error
- [ ] Correct projects appear in each view

### T2.3 Open Project
1. Click a project card
- [ ] Editor panel loads at `/projects/:id`
- [ ] File tree visible
- [ ] Chat panel visible

### T2.4 Star / Unstar Project
1. On project card, click star icon
- [ ] Star fills; project appears in `/projects/starred`
2. Click again
- [ ] Star unfills; project removed from starred

### T2.5 Archive Project
1. Open project settings → Archive
- [ ] Project no longer in main list
- [ ] Returns 404 if visited directly (or shows archived state)

### T2.6 Duplicate Project
1. Open project → options → Duplicate
- [ ] New project created with "(copy)" suffix
- [ ] Original unchanged

### T2.7 Download Project
1. Open project → Download
- [ ] `.zip` file downloaded
- [ ] Zip contains project files

### T2.8 Delete Project (soft)
1. Open project → Delete
- [ ] Confirmation dialog shown
- [ ] Project removed from list

---

## Phase 3 — AI Chat

### T3.1 Send a prompt
1. Open any project
2. Type "Create a hello world React component" → Send
- [ ] Streaming response appears in chat
- [ ] Artifact panel opens with generated code
- [ ] Files appear in file tree

### T3.2 Continue conversation
1. After initial response, send "Add a button that says Click Me"
- [ ] Response continues context from first message
- [ ] File is updated, not duplicated

### T3.3 Message history
1. Reload the project page
- [ ] Previous messages still visible

### T3.4 Prompt enhancer
1. Type a short vague prompt → click Enhance (✨ button)
- [ ] Prompt is expanded with more detail
- [ ] Enhanced version replaces input

### T3.5 Token limit continuation
1. Send a very long prompt that triggers continuation
- [ ] Response continues seamlessly (no broken stream)
- [ ] `(Continuing…)` indicator if applicable

---

## Phase 4 — File Attachments

### T4.1 Attach an image
1. In chat input, click the attachment button (📎)
2. Select a `.png` or `.jpg` file
- [ ] Thumbnail preview shown in input area
- [ ] File included in the message sent to AI
- [ ] AI acknowledges/uses the image

### T4.2 Attach a text file
1. Attach a `.txt` or `.json` file
- [ ] File content visible in chat context
- [ ] AI can reference content from the file

### T4.3 Remove attachment
1. Attach a file → click ✕ on the preview
- [ ] File removed before sending

### T4.4 Multiple attachments
1. Attach 2–3 files at once
- [ ] All previewed
- [ ] All sent with the message

---

## Phase 5 — Prompt Library

### T5.1 View prompt library
1. Open project chat → click the library icon (or `/settings/knowledge` area)
- [ ] Modal or panel opens showing saved prompts

### T5.2 Create a prompt
1. In prompt library, click "New Prompt"
2. Enter title + content → Save
- [ ] Prompt appears in the list

### T5.3 Use a prompt
1. Click a saved prompt
- [ ] Content inserted into chat input

### T5.4 Edit a prompt
1. Click edit on a saved prompt
2. Change the content → Save
- [ ] Updated content saved

### T5.5 Delete a prompt
1. Click delete on a prompt → confirm
- [ ] Prompt removed from list

### T5.6 API — GET `/api/me/prompt-library`
- [ ] Returns `{ prompts: [...] }` when authenticated
- [ ] Returns 401 when unauthenticated

### T5.7 API — POST `/api/me/prompt-library`
```json
{ "title": "My prompt", "content": "You are a helpful..." }
```
- [ ] Returns 201 with created prompt

---

## Phase 6 — CMS (Admin)

### T6.1 Admin CMS Hub
1. Log in as superadmin → go to `/admin/content`
- [ ] Cards shown for Blog, Changelog, Docs, Case Studies, Careers
- [ ] Each card shows published article count badge

### T6.2 Create a Blog post
1. Go to `/admin/content/blog` → "New Article"
2. Fill in: Title, Author, Summary, Content (markdown), Tags → Submit
- [ ] Article appears in list with status "draft"
3. Click "Publish"
- [ ] Status changes to "published"
- [ ] `published_at` timestamp set

### T6.3 Edit a Blog post
1. Click Edit on an existing article
- [ ] Form pre-filled with current data
2. Change the title → Save
- [ ] Updated title shown immediately

### T6.4 Archive a Blog post
1. Click Archive on a published article
- [ ] Status changes to "archived"
- [ ] No longer appears in public `/blog`

### T6.5 Blog — Changelog, Docs, Case Studies pages
Repeat T6.2–T6.4 for:
- [ ] `/admin/content/changelog`
- [ ] `/admin/content/docs`
- [ ] `/admin/content/case-studies`

### T6.6 Slug auto-generation
1. Create new article, type a title with spaces + special chars
- [ ] Slug field auto-populates as URL-safe string

### T6.7 Duplicate slug guard
1. Try creating two articles of the same type with the same slug
- [ ] Second attempt returns an error

---

## Phase 6 (Public) — CMS-driven Marketing Pages

### T6.8 Public Blog listing `/blog`
1. Visit `/blog` while logged out
- [ ] Page loads without error
- [ ] Published blog posts shown
- [ ] Unpublished/archived posts NOT shown
- [ ] Empty state shown if no published posts

### T6.9 Public Blog post `/blog/:slug`
1. Click an article from `/blog`
- [ ] Full article content rendered
- [ ] Markdown headings, bold, code rendered correctly
- [ ] 404 if slug doesn't exist

### T6.10 Public Changelog `/changelog`
1. Visit `/changelog`
- [ ] Timeline layout with version entries
- [ ] Tags (feature/fix/etc.) shown as colour pills
- [ ] Content expandable

### T6.11 Public Docs `/docs`
1. Visit `/docs`
- [ ] Articles grouped by first tag
- [ ] Cards link to `/docs/:slug`

### T6.12 Public Docs article `/docs/:slug`
1. Click a doc card
- [ ] Article renders with sidebar "Related" links
- [ ] 404 for unknown slug

### T6.13 Public Case Studies `/case-studies`
1. Visit `/case-studies`
- [ ] Cards with industry icon, company, tags, summary
- [ ] Links to `/case-studies/:slug`

### T6.14 Public Case Study `/case-studies/:slug`
- [ ] Full content rendered with author + date
- [ ] Back link returns to listing

---

## Phase 7 — Marketplace

### T7.1 Submit to Marketplace (user flow)
1. Open a project → click "Publish" button → select "App Store / Marketplace"
- [ ] `MarketplaceSubmitModal` opens
2. Fill in: Name, Description, Category (select), Tags, optional Icon URL, optional Demo URL
3. Click "Submit"
- [ ] Success screen shown: "Submitted for Review"
- [ ] Listing created in DB with status `pending`

### T7.2 Prevent duplicate submission
1. Try submitting the same project again (while pending/approved)
- [ ] Error: "A pending or approved listing already exists for this project"

### T7.3 Resubmit after rejection
1. Admin rejects a listing
2. User submits the same project again
- [ ] New listing created (previous was `rejected`)

### T7.4 API — GET `/api/projects/:id/marketplace`
- [ ] Returns existing listing for project owner
- [ ] Returns 403 for non-owner
- [ ] Returns 404 if no listing exists

### T7.5 Admin — View pending listings
1. Superadmin: `GET /api/admin/marketplace`
- [ ] Returns list of pending listings with `submitter_email` and `project_name`
2. `GET /api/admin/marketplace?status=approved`
- [ ] Returns only approved listings

### T7.6 Admin — Approve a listing
```
POST /api/admin/marketplace/:id
{ "intent": "approve" }
```
- [ ] Listing status → `approved`
- [ ] `approved_at` timestamp set
- [ ] Audit event written

### T7.7 Admin — Reject a listing
```
POST /api/admin/marketplace/:id
{ "intent": "reject", "reason": "Incomplete description" }
```
- [ ] Listing status → `rejected`
- [ ] `reject_reason` saved
- [ ] Audit event written

### T7.8 Public Marketplace `/marketplace`
1. Visit `/marketplace`
- [ ] Only `approved` listings shown
- [ ] Category filter tabs work (All / Apps / Tools / Templates / Plugins / Other)
- [ ] Search bar filters by name/description/tags
- [ ] Demo URL link opens in new tab
- [ ] Empty state shown if no approved listings

---

## Phase 8 — Collaborators

### T8.1 Invite collaborator
1. Open project → Collaborators tab
2. Enter colleague's email → select role (viewer/editor) → Invite
- [ ] Invite appears in pending list

### T8.2 Accept invite
1. Invited user visits `/api/project-invites/:id/respond?accept=true`
- [ ] User added to project collaborators

### T8.3 Decline invite
1. Respond with `?accept=false`
- [ ] Invite removed; user not added

### T8.4 Remove collaborator
1. Owner opens Collaborators → Remove a user
- [ ] User removed immediately
- [ ] Removed user can no longer access project

### T8.5 Change collaborator role
1. Change a collaborator from viewer → editor
- [ ] Role updated; new permissions apply

### T8.6 Leave project
1. As a collaborator (non-owner), leave the project
- [ ] Project removed from collaborator's list

### T8.7 Real-time collab (Yjs)
1. Open same project in two browser tabs as two different users
2. Edit a file in tab 1
- [ ] Edit appears live in tab 2 without reload

---

## Phase 9 — Settings

### T9.1 Profile Settings
1. Go to `/profile`
2. Change display name + bio → Save
- [ ] Changes persisted, reflected in header

### T9.2 Avatar Upload
1. Upload a new avatar image
- [ ] Avatar updates in header and profile page

### T9.3 General Settings `/settings`
1. Change notification preferences → Save
- [ ] Preferences persisted

### T9.4 Subscription `/settings/subscription`
1. View current plan
- [ ] Plan name, limits, billing date shown
2. Click "Upgrade"
- [ ] Redirected to Stripe checkout

### T9.5 Billing Portal
1. Click "Manage Billing"
- [ ] Redirected to Stripe billing portal

### T9.6 Connectors `/settings/connectors`
1. View available connectors (GitHub, Supabase, etc.)
2. Connect GitHub with a token
- [ ] Connector saved
- [ ] Test tools button returns tool list

### T9.7 Knowledge Base `/settings/knowledge`
1. Add a knowledge entry (text blob)
- [ ] Entry saved and listed
2. Edit / delete entry
- [ ] Changes persisted

### T9.8 Add-ons `/settings/addons`
1. View available add-ons
- [ ] List renders; toggling add-on updates entitlements

### T9.9 App Integrations `/settings/applications`
1. Click "Connect GitHub App"
- [ ] OAuth redirect to GitHub
- [ ] After auth, integration appears as connected

### T9.10 Account Deletion
1. Go to settings → "Delete Account"
2. Confirm with password
- [ ] Account marked deleted
- [ ] Session invalidated; redirected to `/login`

---

## Phase 10 — Cloud & Domains

### T10.1 Cloud overview
1. Go to `/settings/cloud`
- [ ] Projects with deployments listed

### T10.2 Add custom domain
1. Enter a domain → Save
- [ ] Domain appears in list with status pending/active

### T10.3 Remove domain
1. Delete a domain entry
- [ ] Removed from list

---

## Phase 11 — Help Center

### T11.1 Help index `/help`
1. Visit `/help`
- [ ] Categories and articles listed

### T11.2 Help article `/help/:slug`
1. Click an article
- [ ] Article content renders correctly
- [ ] Breadcrumb: Help / Article Title

### T11.3 Search help
1. Use search on help page
- [ ] Returns relevant articles

---

## Phase 12 — Admin Panel

### T12.1 Admin Dashboard `/admin`
1. Log in as superadmin → visit `/admin`
- [ ] Stats: total users, active users, demo users, MRR
- [ ] Plan breakdown chart/list
- [ ] Recent audit events (last 10)
- [ ] Quick links: Users, Demo Accounts, Payments, Activity, Content

### T12.2 Non-admin blocked
1. Log in as regular user → visit `/admin`
- [ ] Redirected to `/login` or 403

### T12.3 Users `/admin/users`
1. View user list with search
- [ ] Search by email/name works
2. Create new user (manual)
- [ ] User appears in list
3. Suspend a user
- [ ] User status → suspended
4. Restore a user
- [ ] User status → active

### T12.4 Demo Accounts `/admin/demo`
1. Create demo account with token budget
- [ ] Demo user created with `account_type = 'demo'`
2. Reset token budget
- [ ] Budget updated

### T12.5 Payments `/admin/payments`
1. View payment events list
- [ ] Events shown with amount, status, date

### T12.6 Activity Log `/admin/activity`
1. View audit log
- [ ] Paged list of all audit events with actor, action, timestamp
- [ ] Filter by action type works

### T12.7 Seed Superadmin
1. `POST /api/internal/seed-superadmin` with the `INTERNAL_TOKEN` bearer token (dev/staging only)
- [ ] Returns `{ ok: true }` on first run
- [ ] Returns `{ ok: true, noop: true }` if already seeded

---

## Phase 13 — Checkpoints

### T13.1 Create checkpoint
1. Open project → options → "Save Checkpoint"
- [ ] Checkpoint saved with timestamp label

### T13.2 View checkpoints
1. Open project → Checkpoints panel
- [ ] List of saved checkpoints shown

### T13.3 Restore checkpoint
1. Click Restore on a checkpoint
- [ ] Confirmation dialog shown
2. Confirm
- [ ] Project files reverted to checkpoint state

---

## Phase 14 — GitHub Integration

### T14.1 Connect repo
1. Open project → Settings → GitHub
2. Enter token + owner/repo → Connect
- [ ] Connection saved

### T14.2 Push to GitHub
1. With connected repo, click "Push"
- [ ] Files pushed to GitHub repo

### T14.3 Pull from GitHub
1. Click "Pull"
- [ ] Latest files pulled into project

---

## Phase 15 — Env Vars

### T15.1 Add env var
1. Open project → Env Vars panel
2. Add `KEY=value`
- [ ] Var saved, available in container

### T15.2 Edit env var
1. Change value of existing var
- [ ] Updated value used on next container start

### T15.3 Delete env var
1. Remove a var
- [ ] Var no longer injected

---

## Phase 16 — Shared Sites & Previews

### T16.1 Share project
1. Open project → Share → enable public link
- [ ] `/site/:projectId/*` URL works without login

### T16.2 Preview authentication
1. Enable password protection on shared site
- [ ] Visiting the URL prompts for password
- [ ] Correct password grants access

### T16.3 Permissions
1. Check `GET /api/shared-sites/:id/permissions/me`
- [ ] Returns correct role for viewer vs editor

---

## Phase 17 — Marketing Pages (Static/CMS)

### T17.1 Landing page `/`
- [ ] Hero, features, CTA visible when logged out
- [ ] "Start building" button goes to `/signup`

### T17.2 Pricing `/pricing`
- [ ] Plans displayed with feature lists
- [ ] Upgrade button triggers checkout (Stripe)
- [ ] Logged-out users redirected to signup before checkout

### T17.3 Enterprise `/enterprise`
- [ ] Page loads with enterprise features
- [ ] "Book a demo" form submits to `/api/marketing/enterprise/demo`
- [ ] Lead saved in DB

### T17.4 Careers `/careers`
- [ ] Open positions listed (from `admin.content.careers`)
- [ ] Apply button / form visible

### T17.5 Resources `/resources`
- [ ] Static content renders

### T17.6 About `/about`
- [ ] Page renders without error

### T17.7 Legal pages
- [ ] `/legal/privacy` renders Privacy Policy
- [ ] `/legal/terms` renders Terms of Service
- [ ] `/privacy` → 301 redirect to `/legal/privacy`
- [ ] `/terms` → 301 redirect to `/legal/terms`

---

## Edge Cases & Security

### S1 — CSRF / unauthorized mutations
1. Try PATCH `/api/admin/content/:type/:id` as a non-admin
- [ ] Returns 403

### S2 — SQL injection attempt
1. In search field, type `'; DROP TABLE users; --`
- [ ] No DB error; treated as literal string

### S3 — Unauthenticated API access
1. Call `GET /api/me/profile` with no session cookie
- [ ] Returns 401

### S4 — Rate limiting (if configured)
1. Fire 20+ rapid login attempts with wrong password
- [ ] Rate limit (429) kicks in after threshold

### S5 — XSS in user content
1. Create a project with title `<script>alert(1)</script>`
- [ ] Title rendered escaped, no alert fires

### S6 — Invalid file URL in marketplace
1. Submit marketplace listing with `icon_url = "javascript:alert(1)"`
- [ ] Rejected with validation error (must be http/https URL)

---

## Regression Checklist (run after every deploy)

| Check | Expected |
|---|---|
| `/` loads when logged out | Landing page renders |
| `/login` submits and sets session | Redirected to `/` |
| `/projects` loads | Project list renders |
| `/projects/:id` loads | Editor + chat render |
| Chat sends + AI responds | Streaming response appears |
| `/blog` loads | List or empty state |
| `/marketplace` loads | Grid or empty state |
| `/admin` loads as superadmin | Stats dashboard |
| `/api/auth/me` returns user | `{ id, email, ... }` |
| Build completes | `pnpm build` exits 0 |

---

## Quick Seed Commands

```bash
# Apply all DB migrations to remote
npx wrangler d1 migrations apply novaarc --remote

# Seed superadmin (run once)
curl -X POST -H "Authorization: Bearer $INTERNAL_TOKEN" https://<your-app-url>/api/internal/seed-superadmin

# Deploy
pnpm build && npx wrangler pages deploy build/client --project-name nova-arc --commit-dirty=true
```
