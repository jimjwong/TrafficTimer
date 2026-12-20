# TrafficTimer

TrafficTimer is a full-screen countdown and count up timer with color cues. It is designed for talks, workshops, meetings, performances, and any setting where the time needs to be understood at a glance.

Created by [Jim Wong](https://jimjwong.com).

## Features

- Countdown and count up modes
- Free accounts with two color steps
- Paid accounts with unlimited color steps and a QR shared display
- Seven bright preset colors and a custom color picker for every step
- Large responsive `MM:SS` or `HH:MM:SS` display
- Green, amber, and red full-screen states
- Flashing negative overtime display
- Gentle ten-second completion chime
- Persistent Sound On/Off controls in setup and countdown views
- Fullscreen mode and screen wake lock support
- Keyboard-accessible controls
- Pause or resume from the countdown screen, or return to setup while the countdown continues
- Back to Timer and Reset controls appear in setup after a countdown has started
- QR code and link for a synced, display-only second device

## Run locally

Use Node.js 24 or newer. Install the server dependency and start the app:

```bash
npm install
npm start
```

Open `http://localhost:9000` and create an account with an email and password. Accounts start on the free tier. Paid accounts see a QR code and link for the shared display. Scan it on a device connected to the same network or Tailscale tailnet. The display fills its browser viewport and follows start, pause, reset, color steps, and overtime. Tap its fullscreen button to hide browser chrome where supported.

Grant or revoke paid access manually from the server machine:

```bash
node set-tier.js person@example.com paid
node set-tier.js person@example.com free
```

Account records are stored in `.data/traffictimer.sqlite`. Keep that directory private and back it up.

## Super admin and billing

Register the admin email in the app, then promote it locally:

```bash
node set-admin.js admin@example.com
```

The Admin link then opens `/admin`. The dashboard shows subscribers, tiers, active and past-due subscriptions, collected payments by currency, invoice links, and an audit trail of access changes. Search subscribers, set access to Free, Paid, or Stripe managed, and suspend or reactivate accounts. Suspension revokes sessions and shared display access. Admin privileges cannot be granted through the web interface.

The super admin's **View as** menu offers Admin, Free, and Paid views. Free preview enforces the two-step limit and hides shared-display controls; Paid preview enables them. Switching views clears the running timer. The choice belongs to the current sign-in session and does not change the owner's permanent role or a subscriber's billing status. Admin APIs remain available to the owner in every preview, so this is a product preview rather than a separate security role.

For Stripe subscriptions, create a recurring Price in Stripe and configure the server environment variables shown in `.env.example`. Set `PUBLIC_BASE_URL` to the public HTTPS origin of this app. Register `https://your-domain/api/stripe/webhook` as a Stripe webhook endpoint for `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, and `invoice.voided`. The subscriber's Upgrade button opens Stripe Checkout. Manage billing opens Stripe's customer portal. The webhook verifies Stripe's signature and updates access and the payment ledger.

The Stripe keys and webhook secret are required to collect live payments. The local Tailscale address alone cannot receive webhooks from Stripe. Google OAuth and automated email verification remain future work.

## Time format

Each field uses a fixed `HH:MM:SS` display. Type digits as you would on a calculator: new digits enter from the right and shift left while the colons remain fixed. For example, typing `800` produces `00:08:00`, and typing `081922` produces `08:19:22`.

For countdown, set the total in Step 1 beside its starting color. Each later step has a lower time remaining. For count up, Step 1 starts at zero and later steps have increasing elapsed times. Free accounts can use two steps. Paid accounts can add more. For a paid 15-minute countdown that turns amber with 10 minutes remaining and red with 1 minute remaining:

```text
Total time: 00:15:00
Step 1: Green (from the start)
Step 2: Amber at 00:10:00
Step 3: Red at 00:01:00
```

## Project structure

```text
index.html   Page structure and controls
styles.css   Responsive layout and color states
script.js    Timer, fullscreen, wake lock, and sound behavior
server.js    Account, tier, QR, and shared timer endpoints
auth.js      Email/password accounts and sessions
display.*    Shared display page
```

## Contributing

Issues and pull requests are welcome. Please keep changes focused, accessible, dependency-free where practical, and suitable for both desktop and mobile displays.

## License

TrafficTimer is free software licensed under the [GNU General Public License v3.0](LICENSE).

Copyright (C) 2026 Jim Wong.
