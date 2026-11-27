# ABPC Public Lecture Flyer Scheduler

Upload a spreadsheet of lectures once. On each send date, at the time you choose, the server makes the flyer (PNG and PDF) and emails it to your list. People sign in with a 6 digit **demo code** that appears on screen (no email needed to sign in). Only addresses you approve in `ALLOWED_EMAILS` can sign in.

## What you need

* A **Railway** account: https://railway.com
* A **GitHub** account (free): https://github.com
* One way to send email (pick one):
  * **Gmail**: free, but on Railway it only works on the **Pro plan** (Railway blocks Gmail style sending on Free, Trial and Hobby).
  * **Resend**: works on every Railway plan, free up to 3,000 emails a month, but you must verify your domain (for example alexander-bernhardt.com.ng) in Resend.

## Step 1: Put the code on GitHub

1. Unzip this folder on your computer.
2. On GitHub, click **New repository**, name it `abpc-flyer-scheduler`, choose **Private**, and create it.
3. On the new repository page, click **uploading an existing file**, drag in everything inside the unzipped folder (including the `src` and `public` folders), and click **Commit changes**.

## Step 2: Create the app on Railway

1. In Railway, click **New Project**, then **Deploy from GitHub repo**, and pick `abpc-flyer-scheduler`. Railway reads the `Dockerfile` and builds it (the first build takes a few minutes).
2. Open the service, go to **Settings**, then **Networking**, and click **Generate Domain**. That gives you the web address, for example `abpc-flyer-scheduler.up.railway.app`.
3. Add storage so your events survive restarts: right click the service (or use the **+** button), choose **Volume**, and set the mount path to `/data`. **Do not skip this.** Without it, your events and settings are wiped on every redeploy.

## Step 3: Add the settings (Variables tab)

Always add:

| Variable | Value |
|---|---|
| `ALLOWED_EMAILS` | Emails that may sign in, separated by commas, e.g. `ezidubem14@gmail.com,feyisayo.akinboboye@gmail.com`. If left empty, **any** email can sign in. |
| `MAIL_FROM_NAME` | `ABPC Ltd / GTE` |

Then **either** Gmail (Railway Pro plan):

| Variable | Value |
|---|---|
| `GMAIL_USER` | `ezidubem14@gmail.com` |
| `GMAIL_APP_PASSWORD` | The 16 character app password (see below) |

**or** Resend (any plan):

| Variable | Value |
|---|---|
| `RESEND_API_KEY` | Your Resend API key (starts with `re_`) |
| `MAIL_FROM` | An address on your verified domain, e.g. `flyers@alexander-bernhardt.com.ng` |

Railway redeploys automatically after you save variables.

### Getting a Gmail app password
1. Turn on 2 Step Verification for the Gmail account: https://myaccount.google.com/security
2. Go to https://myaccount.google.com/apppasswords, name it `Flyer scheduler`, and click **Create**.
3. Copy the 16 character password into `GMAIL_APP_PASSWORD`.

### Setting up Resend
1. Sign up at https://resend.com, open **Domains**, add `alexander-bernhardt.com.ng`, and add the DNS records it shows at your domain provider.
2. When the domain shows **Verified**, open **API Keys**, create a key, and paste it into `RESEND_API_KEY`.

## Step 4: Use it

1. Open your Railway web address, enter an allowed email, click **Get code**, and type the 6 digit code shown on screen.
2. You land on the **Dashboard**: what is scheduled, what has been sent, and the next send. The side panel has **Create flyer**, **Dashboard** and **History**.
3. Click **Create flyer** and follow the 4 steps:
   1. **Upload** your spreadsheet (download the template from that step). Columns: `title, address, phone, date, time, timezone, gate_note`, plus optional `send_to`.
   2. **Review details**: open any lecture to see its flyer, download it, or remove it.
   3. **Emails, date & time**: who receives the flyers, and the date and time (Lagos time) they go out.
   4. **Schedule**: check the summary and confirm.
4. Flyers go out within a minute of their send time. In **History** you can view, download or cancel any flyer, and **Send due flyers now** sends anything already due straight away.

## Good to know

* **Demo sign in:** because the code is shown on screen, anyone who knows an allowed email can sign in. Keep `ALLOWED_EMAILS` short, and when you want real security add `LOGIN_MODE=email` so codes are emailed instead (needs the email settings above).
* Each flyer is emailed once and then shows as **Sent** in History. If sending fails, it shows **Retrying** with the error and tries again every minute.
* To let someone else sign in, add their email to `ALLOWED_EMAILS`. Removing an email signs that person out.
* The flyer design, email design and fonts are built into the app; no outside design services are needed.
* Health check: `/healthz` returns `{"ok":true}`.

## Alternative: deploy without GitHub

Install Node.js, then in the unzipped folder run:

```
npm install -g @railway/cli
railway login
railway init
railway up
```

Then do Steps 2.2, 2.3 and 3 in the Railway dashboard.
