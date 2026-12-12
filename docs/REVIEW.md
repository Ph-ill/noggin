# Noggin mobile design review

Each pass used headless Chromium with a 390 × 844 mobile viewport at 2× in light and dark. The PNGs in [screenshots-review](../screenshots-review/) show the final pass. All illustration, font and preview assets in this review run locally.

## First pass

The reading character and warm hills gave Now a recognizable focus. A cloud came too close to the wordmark. The Stuck state pushed the secondary controls below the fold. Shopping detail repeated every ingredient as a giant title, and a comma in “1 lemon, zest and juice” created a spurious ingredient.

Moved the cloud, condensed the steps view, simplified the list title and kept multiline ingredient rows intact. Gave contacts a monogram, notes a ruled writing surface and video previews an explicit play target.

## Second pass

The shorter focus card fit, but cropping the sky put the header against the scenery. The last checked grocery still sat behind the navigation. Inbox timestamps were repetitive, and dark-mode unchecked boxes needed stronger outlines.

Resized the sky and character independently, tightened list spacing while keeping touch targets, strengthened checkbox outlines and grouped captures by date. Spaced out demo timestamps to check alignment. Enlarged the login illustration to make better use of the space above the sign-in card.

## Third pass

Reviewed the full set again, including the animated completion state. The tighter list fit all six sample rows. The step layout had lost its flowers because a CSS selector also moved the decorative groups. The completion card competed with the next task underneath. The recipe footer needed more room.

Scoped the transform to the character, softened the background during completion, and tightened spacing between recipe steps. Regenerated both themes and exercised capture, credential rejection, correction, editing, cross-client updates, theme switching, completion and undo in Chromium. Browser screenshots do not verify device microphones, haptics or platform-specific home-screen installation.

## Artifacts

Reviewed the [artifact screens](../screenshots-review/) in light and dark at 390 × 844 and 2×, both in the browser and with the simulated Telegram bridge. All examples use disposable demo accounts.

1. The tracker preview cut off halfway through a label. Repeated dates competed with the useful details. Kept one counter and a count of the others, and replaced dates with chevrons in the Artifacts list.
2. The last add-item row slipped behind the Mini App navigation. Tightened section spacing, straightened dividers and kept checklist rows at least 52 pixels tall. Checked the poll reveal and three rapid counter taps.
3. The routine footer was just visible behind the bottom bar. A smaller ring and tighter controls fit the next step and all three footer actions above it. Rechecked both themes, deep linking, pause, undo, field editing and plain-text rendering.

The review used Chromium with in-memory requests and DOM input events because the sandbox blocks local listeners. Telegram and haptic events were simulated. The API tests exercise the live event stream separately.

## Auto-archive

Reviewed [Settings and Archive](../screenshots-review/) at 390 × 844 and 2× in both themes, with and without the simulated Telegram bridge.

1. The separate automatic restore button slipped behind the navigation. Moved that choice into the Restore all confirmation and tightened the Archive heading and row gaps.
2. All six captures fit, but Telegram’s safe area still cut through the first nudge control in Settings. Reduced section margins and checked again. The helper, count, Undo and first nudge row now fit without shrinking tap targets.

Exercised both entry points, Telegram Back, batch Undo, individual restore, Find and confirmed Restore all. Chromium used in-memory requests because local listeners were unavailable. The integration tests checked SSE separately.
