# SeShatHub
The terminal hub for the SeShat Suite of apps.

## Legacy iOS

On iOS 9 and older, the Hub opens a simplified online-only view. Sign in to
view, add, edit and delete tasks and notes, mark tasks complete, and pin notes.
Pantry also opens this view on iOS devices without native dialog support,
including iOS 12.
Use **Pantry shopping lists** to create personal lists and add, edit, check or
remove items on accessible personal and shared lists. List changes are online
only; checkout, inventory, and other Pantry features require a newer device.
Open **SeShat Golf** from the legacy view after signing in. Golf uses the same
account and requires an internet connection. Scores, rounds, course information
and photos are shared with other devices; GPS also requires location permission
and a device capable of obtaining a location. On iOS 9, scan scorecards on a
newer device, save the course there, then use **Refresh** on the iPad. Photo
uploads on older devices may be stored as resized images rather than separate
storage files.
New items use the default Work category; new tasks use Medium priority and
have no due date. Use a newer device for unsupported apps, detailed task fields,
reminders and offline access. Removing a session from the device does not
revoke it on the server.

## SeShat Habits

Apply `supabase/migrations/20261214000000_habit_definitions.sql` in the
Supabase SQL Editor to enable habit settings and dashboard insights. This
uses the existing `habit_logs` table and keeps existing entries intact.
Apply `supabase/migrations/20261214010000_soda_tracking.sql` as well to enable
the drinks tracker. It stores drink type, amount in ounces, time, and optional
sugar and caffeine values separately from existing habit logs. Enter nutrition
values for the amount consumed; missing values are shown as unknown, not zero.
One serving is 12 oz. Set an optional daily limit, edit or remove entries, and
view seven-day averages and the last 30 days of activity. Streaks count days
with logged drinks, ending on the selected day, up to 30 days.
Sign in on the Hub, then open Habits to log an amount, edit or remove a
day's entries, and view the seven days ending on the selected local date.
Entries added to another day are recorded at noon local time.

Create custom habits with units and quick-add amounts, and set optional
daily minimum goals or maximum limits on any habit. Archive custom habits
to hide them while retaining their history; restore them from the archived
list. Habit units cannot be changed after creation, so historical amounts
stay meaningful; built-in names also remain fixed for the Hub's quick-log
cards. The dashboard shows today's goal status, the most recent entry in
the last seven days, and seven-day water totals and daily averages. A
maximum is shown as within limit until it is exceeded.

## SeShat Pantry

Open `pantry.html` and use your browser's install or **Add to Home Screen**
option to save Pantry separately from SeShat Hub, with its own icon.

Pantry uses the Hub's Supabase account. In the SQL Editor, run
`supabase/migrations/20261204000000_pantry_tables.sql` once, followed by
`supabase/migrations/20261204010000_pantry_checkout.sql`, then
`supabase/migrations/20261205000000_pantry_pricing.sql`, and
`supabase/migrations/20261205010000_pantry_deposit_overrides.sql`. If you
already ran the earlier Pantry migrations, only run the last file. The
checkout functions are required before trips can be saved.

Sign in on the Hub, create a list, add items, and check off what you buy.
Review the checked items before saving a trip; saving removes only those
items from the list in the same database transaction. An interrupted save can
be retried safely from the same browser tab. Receipt photos are optional and
stored in the private `pantry-receipts` bucket. Trip history opens a
short-lived link to the photo.

Open **House pantry** for a dedicated inventory view and use **Add to pantry**
to log items at home. Enter decimal quantities (such as `0.5` for half a
container), set low-stock levels, and add items that need restocking to your
shopping list. Set a low-stock level greater than zero to enable the alert.
Select an item to expand its controls and optionally record its container size
(for example, `500 g` per bag). To enable container sizes, apply
`supabase/migrations/20261205050000_pantry_stock_container_size.sql` in the
Supabase SQL Editor after the earlier pantry stock migrations.

For storage locations, apply
`supabase/migrations/20261206030000_pantry_storage_locations.sql` after the
household migration. Open **House pantry** to see illustrated Pantry, Fridge,
Freezer, and custom-location doors. Select a door to animate it open and show
that location's items; use **All locations** or **Not set** for all or
unassigned inventory. Set a location when adding a pantry batch or expand an
entry to edit it. Choose Pantry, Fridge, Freezer, or type a custom location;
leave it blank when unknown. Summary counts cover all locations; **Add low items**
uses the open location.
When adding an item from a location-filtered view, its location is prefilled
and can be changed or cleared.
Locations sync with their personal or shared pantry entry. Checkout places
purchases in an unassigned batch so they are not mixed with stock already in
a known location; assign the location after checkout.

Use **Move** on a collapsed inventory card to transfer a whole batch between
Pantry, Fridge, Freezer, existing custom locations, or **Not set**. No need to
expand the editing controls. Transfers keep quantity, photos, dates, and labels
unchanged and never merge batches. Moving to Freezer does not imply a frozen-on
date or a safe storage period. If someone moved the batch while the review was
open, the transfer is rejected; refresh and reopen it. Transfers need a
connection and are not included in quantity/removal Undo.

The **Your kitchen overview** section combines the use-first shelf, batches
at their configured low-stock levels, and today's saved breakfast, lunch, and
dinner for the current personal or household workspace. Select a stock item
to find and expand it, or open the meal plan to make changes. Servings are
shown when saved with a meal. **Refresh overview** reloads inventory and today's
plan; connection or plan-loading failures are displayed rather than presented
as an empty plan. The overview uses this device's local calendar date.
These shortcuts and overview require no additional SQL beyond the existing
Pantry migrations.

For restock targets, apply
`supabase/migrations/20261206040000_pantry_restock_targets.sql` after the
storage locations migration. Expand an entry to set or clear its optional
target. The target is shared by entries with the same case-insensitive name
and unit and the same barcode (or no barcode); quantities are combined across
dates and locations, including different container sizes. Personal and
household targets are separate. Changing an item's identity or moving stock
between workspaces does not move its target.

**Review restock suggestions** shows the amount needed to reach each target
for items visible in the selected location; totals still include every
location. Items already on the current shopping list, including the cart,
are omitted rather than changed. Review, edit, or deselect quantities before
adding them. Existing low-stock thresholds and the **Add low items** action
remain independent.

For weekly meal planning, apply
`supabase/migrations/20261206050000_pantry_meal_plans.sql` after the household
migration. Open **Meal plan** to assign saved food recipes to
breakfast, lunch, and dinner for each day. Plans are saved separately for
your personal pantry and household workspace; household members can edit
shared plans. Use **Review ingredients for shopping list** to select the
planned recipe ingredients to add to your current list. Recipe details are
saved with the plan so planned meals remain readable if a recipe is later
changed or removed.
Recipes that use pantry items past or within three days of their best-before
date are marked in the recipe picker; selecting one shows which items match.
This is a suggestion only and does not change the plan or shopping list.

For the kitchen workflow tools, apply
`supabase/migrations/20261208000000_pantry_kitchen_tools.sql` once after
the earlier Pantry and recipes migrations. **Put groceries away** opens
after checkout and is also available in **House pantry**. Assign locations
to selected unassigned batches; blank locations are skipped. The review
moves whole batches, which may include older unassigned stock, and saves
all selected assignments together or none if inventory changed.

Search inventory by name, location, or portion label across all storage
locations. Low-stock and restock actions use the currently visible items;
summary counts still cover every location. The **Use first** shelf shows
positive stock past or within three days of its best-before date, with
matching saved food recipes available for ingredient review.
Optional **Frozen on** dates and portion/leftover labels describe batches;
they do not predict safe storage times. New purchases never merge into
frozen or labelled batches.

Quantity changes and batch removals offer **Undo** for the last action on
this browser, account, and workspace for up to 24 hours. Undo checks current
access and refuses to overwrite subsequent changes. Metadata edits and
put-away assignments are not undoable.

Food Recipes supports optional servings and structured ingredient
name/quantity/unit rows. Include every ingredient in these rows when using
them: they replace free-text ingredients for shopping and scaling, while
the original text remains available as a reference. Blank quantities stay
unmeasured (for example, salt to taste). Adjust servings on recipe cards,
in shopping ingredient reviews, or per meal-plan slot. Meal plans save the
chosen servings and scaled ingredient snapshot. Legacy ingredient text is
never parsed or scaled automatically; household recipes are unchanged.

Pantry caches the app shell and each opened personal or household list on this
device. While offline, you can view the last saved list, add items, and check
items in or out of the cart; those changes are kept locally and synced when
the connection returns. Adding and checking items are the only offline edits.
Checkout, list management, pantry inventory, and other changes still need a
connection. Open Pantry online at least once on each device before relying on
offline access; pending changes sync when that same signed-in account reconnects.
The saved list and pending changes remain in this browser's site data; use a
trusted device, and do not clear site data until queued changes have synced.

For best-before tracking, first deploy the updated `send-reminders` Edge
Function (see **Browser push reminders** below), then apply
`supabase/migrations/20261206010000_pantry_expiry.sql` after the Pantry
appearance and push reminder migrations. Add or edit an optional date on a
house pantry entry. Add separate entries for batches with different dates;
each entry has its own quantity. Checkout adds purchases without a date to an
undated entry, never to a dated batch. The pantry flags dates within three days
and past dates while the quantity is greater than zero. A best-before date is
not by itself a determination of food safety.

The database schedules a push reminder for 9 a.m. three days before the date,
using the time zone of the device where the date was saved. If that time has
passed but the date has not, it schedules the reminder immediately. Deleting a
batch, removing its date, or setting its quantity to zero cancels its reminder.
Push requires the existing sender and Cron setup and notifications enabled on
each device in Settings; see **Browser push reminders** below. Updating the
date from a device in a different time zone changes the reminder time zone.
Already-past dates are flagged in the app, but do not generate push reminders.

For item photos and emoji, apply
`supabase/migrations/20261206000000_pantry_item_appearance.sql` after all
earlier Pantry migrations. On a shopping list or expanded pantry item, choose
**Photo / emoji**. Generic items get an automatic emoji; you can choose a
different one, or upload your own JPEG, PNG or WebP (up to 10 MB). Only upload
photos you have the right to use. Uploads are stored in the private
`pantry-item-photos` bucket. Replaced or removed photos are not automatically
deleted from storage because other items may still use them.

Optionally enter a UPC/EAN barcode or scan it with a supported browser and
camera, then look it up and confirm the product before saving. Camera scanning
requires a secure context and permission; manual entry works without it. The
lookup sends the barcode to Open Food Facts; loading its product image also
contacts its image servers. Coverage is incomplete and photos can be missing
or unavailable, so an emoji is always used as a fallback. Product images are
from Open Food Facts contributors under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/);
the product link gives source and contributor information. Product packaging
may carry separate rights. The confirmed appearance follows a stock item to a
shopping list and a checked list item through checkout into stock.

Use **Add by barcode** directly from a shopping list or House pantry to reuse
the camera scanner or enter a code manually. Camera access is requested only
after **Scan with camera**; unsupported browsers can use manual entry.
Look up and confirm a found product, then continue to item details to review
the name, quantity, and location before saving anything. A confirmed stock
product can prefill its container-size text; prices, dates, and shopping-list
package sizes are not inferred. Unknown products can retain their manually
entered barcode with an item name and emoji fallback, without a product photo.
Cancelled lookups do not create items; failed item saves retain the draft.

Use **Add from food recipe** or **Add from household recipe** on a shopping
list to select ingredients from your saved recipes. Ingredients already in
your house pantry are unchecked by default; review the selection before adding.

In **Add with details** or **Edit**, quantity and its unit describe how much
you buy (for example, 2 bags); optional size describes each item (500 g per
bag). Price is per quantity unit. Package sizes and drink deposits are in
optional sections. The app suggests tax classes for some recognizable items;
ambiguous names remain unknown. Check suggestions against the product and
your region, or choose a class yourself. Previously reviewed choices for a
matching name take precedence. Choose a Canadian province or territory in **Shopping region**.
The choice is stored per account on this browser, so each device can use the
region where it is shopping. Alternatively, click **Use my location**:
the browser asks permission and sends coordinates rounded to 0.1 degree to
OpenStreetMap Nominatim to identify the region. Verify the result, particularly
near borders. If permission is blocked, allow location in the browser's site
settings or select a region manually. Pantry never automatically requests or
stores coordinates.

Estimates use the selected region's standard GST/HST/PST/QST rates. Item tax
classes can differ by province and must be reviewed when switching regions.
GST-only in an HST province and liquor tax outside BC are treated as unknown,
not zero. Deposit rules vary by drink, container material and size; only
identifiable cases are estimated automatically. Unknown deposits and taxes
are excluded and flagged, and recycling and handling fees are not included.
For a beverage with no detected container count, use **Edit** to enter the
number of deposit-bearing cans or bottles per package.
Users can enter a per-container deposit override; overrides are saved per item
name and region in Supabase and sync across devices. Review receipt line
prices, item tax classes, and package details at checkout; the last reviewed
price and tax for a matching name are suggested on future lists. The matching
name can refer to a different size or product, so verify suggestions. Actual
receipt tax and deposits are stored separately and are not automatically
apportioned to items.
References: [CRA provincial rates](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/charge-collect-which-rate/calculator.html),
[CRA basic groceries](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/4-3/basic-groceries.html),
[BC beverage deposits](https://www2.gov.bc.ca/gov/content/environment/waste-management/recycling/recycling-system-regulations/advancing-recycling-in-bc),
[Alberta deposits](https://www.albertadepot.ca/frequently-asked-questions),
[Saskatchewan deposits](https://sarcan.ca/wp-content/uploads/2025/10/Accepted_Items__Deposit_Amounts.pdf),
[Nova Scotia deposits](https://divertns.ca/faq/why-am-i-charged-deposit-when-i-buy-bottled-drinks),
[New Brunswick deposits](https://encorpatl.ca/rc-operators/rc-nb/),
[PEI deposits](https://www.princeedwardisland.ca/en/information/land-and-environment/beverage-container-refunds-program-changes),
[Ontario alcohol deposits](https://www.thebeerstore.ca/return-empties/bag-it-back-odrp),
[Quebec deposits](https://consignaction.ca/en/deposit-refund-system-modernization/),
and [Newfoundland and Labrador deposits](https://mmsb.nl.ca/programs/used-beverage-containers/).

Each item links to its Flipp search. An optional Canadian postal code is
stored on that device and included in the Flipp link. This opens Flipp rather
than fetching deals into Pantry; no partner API access is configured.

Receipt OCR is optional and uses Tesseract.js locally in the browser, not
Gemini. The browser downloads the OCR library and English language data on
first use; no receipt image is sent to an OCR service. OCR suggestions can be
wrong or duplicate list items, so review them before adding them to a trip.
The photo can also be saved without scanning. The site and cloud data require
an internet connection, and the scanner supports JPEG, PNG, and WebP images
up to 10 MB. No Gemini key or Edge Function is needed.

### Shared household

Deploy the updated `send-reminders` function first, then apply
`supabase/migrations/20261206020000_pantry_households.sql` after all earlier
Pantry and push migrations. Open **Household** in Pantry to create a household
or accept an invitation. Each account can belong to one household at a time.
The owner can invite by email, cancel invitations and remove members; members
can leave. Invites are visible after signing in with a matching confirmed email.
The invitation button prepares an email in your own email app; it does not send
email automatically. Invitations can also be declined.

Use **Personal** and **Household** to switch workspaces. Existing data remains
personal until you move individual pantry entries or whole lists. Household
members can edit shared entries, lists, and purchases; only the owner can move
shared entries or lists back to personal. Leaving or removal immediately
revokes database access to shared data; it does not copy that data into the
departing member's personal pantry. Previously issued signed links remain
usable until they expire (up to five minutes for item photos or one minute
for receipts), and members retain access to files they uploaded themselves.

Shared checkouts create household stock and shared trip history. Recipe
collections, price memory and deposit overrides remain personal. Household
views refresh periodically when no form or dialog is being edited; use
**Refresh** for an immediate update. Best-before reminders go to all current
members with notifications enabled, subject to the push setup below. The
batch's saved time zone determines reminder timing.

## Browser push reminders

The Hub uses standard Web Push, not OneSignal. Each authenticated user can
manage only their own browser subscriptions through Supabase row-level
security. Notification titles contain the task or event name and may appear
on the device's lock screen.

**Reminders do not work until the steps below are completed and a real
end-to-end reminder is tested.** Supabase usage limits and pricing still apply.
The prior OneSignal `send-reminders` function must be replaced before scheduling
the new one. Do not schedule both senders.

1. Apply `supabase/migrations/20261107000000_push_reminders.sql` if it is not
   already applied. Apply `supabase/migrations/20261107010000_push_config.sql`
   as well. The first migration is not safe to run a second time.
2. Visit `/SeShatHub/push-key-setup.html` on the deployed site and generate
   keys once. Copy them directly from the page into Supabase; never put the
   private key in chat, SQL, a public file, or Git.
3. In Supabase Edge Function secrets, add `VAPID_PUBLIC_KEY` and
   `VAPID_PRIVATE_KEY` using their matching values. Set `VAPID_SUBJECT` to an
   administrator's contact URL or `mailto:` address. The sender uses
   Supabase's default secret key for service authentication and its
   administrator client.
4. In Supabase SQL Editor, replace `<public-key>` below with **only the public
   key** and run it:

   ```sql
   insert into public.push_config (id, vapid_public_key)
   values (true, '<public-key>')
   on conflict (id) do update set vapid_public_key = excluded.vapid_public_key;
   ```

   The public key in the table must match `VAPID_PUBLIC_KEY`. Keep the same
   key pair; rotating it requires existing devices to resubscribe.
5. Deploy the new `send-reminders` Edge Function:
   `supabase functions deploy send-reminders`. This replaces the earlier
   OneSignal function. The sender requires the default Supabase secret key in
   the `apikey` header and validates push service endpoints before making
   network requests.
6. In Supabase Vault, create secrets named `seshat_push_function_url` containing
   `https://<project-ref>.supabase.co/functions/v1/send-reminders`, and
   `seshat_secret_key` containing the project's default secret key. Do not put
   that key in chat or Git. Enable Supabase Cron and `pg_net`, then schedule the
   sender once:

   ```sql
   select cron.schedule(
     'send-seshat-push-reminders',
     '* * * * *',
     $$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets
               where name = 'seshat_push_function_url'),
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'apikey', (
           select decrypted_secret from vault.decrypted_secrets
           where name = 'seshat_secret_key'
         )
       ),
       body := '{}'::jsonb
     );
     $$
   );
   ```

7. Publish the site over HTTPS. Sign in, open **Settings**, and enable
   notifications on each device. On iOS, add the site to the Home Screen first.
   Create an upcoming task or event with a reminder and confirm it arrives.
   Browser push subscriptions are not transferable between accounts; turn off
   notifications before switching accounts on a shared browser.

Task reminders default to one day before, at 9:00 a.m. in the device's local
time zone. Calendar reminders default to one day before the event; events
without a start time use 9:00 a.m. Users can select additional one-hour,
15-minute, and custom-minute reminders. Select **Create Event** to open the
creation form, or select **Edit** on a calendar event
to change its details, times, or reminders. Existing custom reminders are shown
as comma-separated minutes; remove an entry to remove that reminder. Only
reminders whose scheduled time is still in the future are scheduled.
The sender marks a reminder sent when at least one push service accepts it; a
failure on another device is recorded in `last_error`. Acceptance does not
guarantee that a device displayed the notification.

## Recipes

The Home & Life section links to separate Household Recipes and Food Recipes
pages. Each page can add, edit, search, and delete recipes, including their
ingredients, instructions, and notes. Recipes belong to the signed-in user and
are stored in Supabase; they are not shared between accounts.
Select a recipe's name to expand or collapse its details and actions.

Before using these pages, apply
`supabase/migrations/20261108000000_recipes.sql` in the Supabase SQL Editor or
through the project's normal migration process. The migration creates the
`seshat_hub_recipes` table and its per-user row-level security policy without
changing any existing `recipes` table; it must only be applied once. Deploy the
site files after applying it.

To enable image and PDF attachments, also apply
`supabase/migrations/20261108010000_recipe_attachments.sql` once, after the
recipes migration. It creates a private Storage bucket and per-user access
policies; Supabase Storage usage limits and pricing apply. Save a recipe first,
then use its **Upload files** control to attach JPEG, PNG, GIF, WebP or PDF
files up to 10 MB each. Attachments can be opened or removed from the recipe.
Deleting a recipe through the page also deletes its attachments.

## Projects
- Stern Archive: https://github.com/baerxiii/stern-archive

## E-book reader

Open the browser-based reader at
https://baerxiii.github.io/SeShatHub/ebook-reader.html. It reads local EPUB,
MOBI and PDF files without uploading them; PDF pages can be selected and
zoomed, and EPUB and MOBI books support page navigation, a table of contents
when available, and text sizing for reflowable books. MOBI books must be
unprotected; DRM-protected books cannot be opened.
Select **Full screen** for a larger reading area; tap the left or right edge
of a local EPUB, MOBI, or PDF page to turn pages. **Controls** opens the
reading toolbar, and **Exit full screen** returns to the normal view. On
browsers without full-screen support, the reader fills the browser window.
Google Drive previews use Google's own page controls.
The reader libraries load from external CDNs, so an internet connection is
needed when opening the reader. If a library fails to load, reconnect and
reload the page.
You can add Internet Archive item URLs or identifiers and Google Drive shared
file links to a visual bookshelf. Archive items open on Internet Archive. Select **Read in SeShat
reader** on a Drive book to view it using Google's embedded preview, or open it
in Google Drive. Google controls preview support and access; the signed-in
Google account must be able to access the file. If preview is unavailable,
download the EPUB, MOBI or PDF and open it locally in the reader instead. Drive
files are linked, not copied into the Hub.
Opening a shelf item records it under Recently Read. The shelf and reading
history are stored in that browser, not synced between devices. Internet
Archive controls book access; restricted items may show only a preview, and
omitted pages cannot be unlocked by the Hub.
