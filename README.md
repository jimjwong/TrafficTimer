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

Account records are stored in `.data/traffictimer.sqlite`. Keep that directory private and back it up. Billing and Google OAuth are planned for a later version.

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
