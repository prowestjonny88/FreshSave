# FreshSave SULAM verification

Reviewed all 22 pages of *Bug Tickets & Improvements SULAM.pdf* against the local app. The table records the implemented behavior, including later decisions on the header and filters. Checks used local demo data and Chromium.

| Ticket | PDF pages | Outcome |
|---|---|---|
| 1 | 1–2 | Tap an active row to edit. The coral Sell action appears for eligible, in-date Bakery, Pantry & Groceries and Drinks items. History has no Sell action. The listing inherits date and type. Tabs scroll horizontally in one row. Sell food and Add food align right. |
| 2 | 2 | Sell food opens barcode lookup directly after any required first-time pickup setup. The intermediate landing page is gone. |
| 3 | 3 | The screenshot shows barcode lookup. Camera and typed entry are available. The camera starts on request. |
| 4 | 4 | Removed the separate Edit barcode action. |
| 5 | 5–6 | Unknown valid code 2603210543169 opens product registration. Invalid 2603210543163 shows Add food under the error and opens a blank manual form. |
| 6 | 7 | Both selling category menus offer only Bakery, Pantry & Groceries and Drinks. Household tracking retains its other categories. |
| 7 | 8 | Removed the food type and storage selector. Kept both seller declarations. |
| 8 | 9 | Synthetic 3024 × 4032 HEIC converted to JPEG and persisted after publication. Large JPEG and PNG, corrupt file, retry and four-photo limit checks passed. Reproduction with the original device file remains open. |
| 9 | 10 | Listing date step has no redundant checkbox. Date validation remains. |
| 10 | 11 | Review publishes directly without a set-aside checkbox. Linked stock moved from 3 to 1 on publication and back to 3 on withdrawal. A repeated close returned no extra units. |
| 11 | 12 | Title and price lead into gallery, description, pickup and seller in reading order. Desktop uses two columns. Pickup shows availability separately and omits duplicate seller name and green panel. Owners get Manage at bottom right. |
| 12 | 13 | My activity replaces Your activity. |
| 13 | 14 | My listings uses one horizontally scrollable tab row. Edit is in the bottom-right overflow menu. |
| 14 | 15 | Matching offers appear directly with pagination. Removed Near, distance explainer and Browse all. Mock GPS in Mont Kiara with a 2 km radius included Kiara Pantry Mart and excluded Telawi Fresh Mart despite the saved Bangsar preference. Unpinned offers remain visible under Show all. |
| 15 | 16 | Area picker has a top-right close icon and Use my location last. Current location identifies GPS selection. Removed the city input and distance disclaimer. |
| 16 | 17 | Category results omit the count, sort row and yellow category label. Per later instructions, date and price controls remain behind the filter icon. |
| 17 | 18 | Show all is first and selected by default. |
| 18 | 19 | General and category empty results say “No listings match right now.” No additional reset prompt. |
| 19 | 20 | Customer orders omits the Rescue heading and separates the empty message from My listings. |
| 20 | 21 | Later duplicate-button fix takes precedence. Today has the header camera. My food keeps its labeled page action. Other pages omit the header shortcut. |
| 21 | 22 | Profile supports English and Bahasa Melayu. The saved preference survives reload. Product names and user-entered text stay as entered. Sampled visible labels and accessibility text across routes. Rare server errors and every possible translation were not individually exercised. |

## Test evidence

- TypeScript and production build passed. Vite reported a chunk-size warning.
- 33 Node tests passed, including repeat withdrawal and persisted preferences in `tests/refactor.test.mjs`.
- Buyer, contrast, seller, seller follow-up, security, simplified UI and tracking suites passed 277 checks in total, including the tracking rerun after fixing checklist spacing.
- 75 responsive checks passed across 320, 390, 430, 768, 1024 and 1440 px. The desktop scan found no unnamed controls, unlabeled fields, missing image descriptions or duplicate IDs in the tested routes.
- `tests/e2e-sulam.mjs` exercises the PDF examples at 390 and 1440 px. Set `FRESHSAVE_TEST_HEIC` to a local HEIC path to exercise conversion. Otherwise the suite uses the standard test image. `tests/listing-photos.mjs` covers large uploads and recovery.

This run used simulated GPS, seeded pickup pins and local storage. It did not exercise hosted Supabase, live map search, physical cameras or a production deployment.
