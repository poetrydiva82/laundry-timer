# Laundry Timer

Direct-link timer PWA: scan a camera-readable QR, tap the link prompt, and the matching timer starts automatically. Visitors do not need to open the app's scanner, select an identity, or install from an app store. First visit uses the household label unless someone chooses their name later.

## Direct QR labels

| Label | URL suffix | Timer |
| --- | --- | ---: |
| Cold Wash | `/#/start/washer-cold` | 37 min |
| Warm Wash | `/#/start/washer-warm` | 41 min |
| Hot Wash | `/#/start/washer-hot` | 57 min |
| Dryer | `/#/start/dryer` | 60 min |
| Dishwasher | `/#/start/dishwasher` | 115 min |
| Freezer Drink | `/#/start/drink` | 15 min |

The existing Setyl labels encode `setyl.it/<ID>` and open Setyl, so they cannot be used for direct camera-to-timer links. Replace or cover each printed QR with a new QR generated from the Laundry Timer route. A regular printer and printable sticker sheet can do this; the Brother PT-N10 cannot print QR/barcodes.

## Dashboard and alerts

Everyone who joins the private household can see who is using each appliance, the remaining time and finished cycles waiting for someone to empty them. The dashboard checks for updates every five seconds while visible. Repeat scans select the existing cycle and leave its end time alone. The public link by itself opens a local timer with a remembered display name. Check for “Household timers” in the browser used to scan your QR codes. “This phone only” means that browser needs your invitation to share new timers.

For each Android phone, use Chrome and choose Notifications, then Enable alerts. For iPhone, open the site in the browser used for QR scans, choose Share and Add to Home Screen, launch the installed app and enable alerts there. iOS 16.4 or later supports push for installed web apps. iOS 17.2 and later can copy the pairing cookie at install time. Check that the original browser shows “Linked to app” before relying on closed-browser QR alerts. If it does not, use the installed app. Browser and installed-app timers have separate local storage. Manage a timer where it was started.

Use Test now, then Test in 30 sec. Wait for the close prompt before closing the app. Last send reports the push provider’s response. Last received records a notification displayed by the service worker. The delayed test is separate from the minute check. To verify scheduled alerts, look for an active background check and test a one-minute custom timer with the app closed. Allow for the next minute check and network delivery time.

## Private household

Open your personal invitation in your normal phone browser and choose Join household. Keep the link private. If you install the iPhone app separately and it doesn’t recognize you, use Timer history and Join household to paste your invitation code there too. Choose Notifications and Enable alerts on each phone. Use the member button to review household settings or disconnect. In My household, each member can also choose whose timers they get email notifications for: everyone's, only their own, selected people's, or none. That choice affects email only, not phone alerts or completion texts.

The starting browser can extend or cancel a timer. Once it finishes, anyone in the household can tap Mark emptied or Moved to fridge on their dashboard. History records who started the timer and who took care of it. Unconnected browsers keep a separate local list of the 200 most recent closed timers. Earlier erased timers cannot be restored. Share previews show only the selected timer or the loaded list. Use the phone’s share sheet to send by Messages or email, or copy and paste into a draft. Sharing requires a deliberate action.

Every phone with household notifications enabled and push connected can receive start and finish alerts. Any open household dashboard can trigger finish alerts. Email and finishes when all dashboards are closed depend on the authorized Google minute check. No Google Sheets integration is used. The household owner can connect one SMSGate Android phone for completion texts only. The SMSGate app must stay online with its cloud service running. Carrier terms and rates apply.

## Test the direct QR flow

Open the published HTTPS site on a phone, scan one of the replacement QR codes with the phone's regular camera, and tap the link prompt. The timer starts as soon as the timer page opens. The dashboard page retains controls for custom duration, extension, cancellation, and marking an appliance emptied.
