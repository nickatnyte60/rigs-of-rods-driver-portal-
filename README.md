# Driver Portal

A small web app where school bus drivers sign in with a username and password to:

- **See their routes on the Bartlett map**: each AM and PM run with report and depart times, the bus, the school, rider counts and dispatch notes. The route is drawn along the actual streets, from the bus lot to the school (or back), with arrows for the direction of travel, and **Show on map** zooms to any stop. The **Routes** tab shows today's runs, then the next two weeks and the past week one line a day: days with no school say why (a holiday, a break), and a day that's different (covering another driver's route, a spare bus, a note from dispatch) is marked and explained on that day only.
- **Use the whole city map** (the **Map** tab), with today's route drawn on it. Point at the map to see the street and RoR coordinates.
- **Do their pre-trip inspection**: a 54-item school bus checklist (engine, driver's area, safety equipment, warning lights, stop arm and crossing arm, passenger area and emergency exits, wheelchair lift, tires, brakes, body) marked OK, Defect or N/A, with defect notes, a safe-to-operate answer, a certification checkbox and a typed signature. Unfinished inspections are saved on the device.
- **Do a post-trip after every run** (the **Post-trip** tab): it starts with the **child check** (walk to the back and check every seat; the driver confirms no children are on board and the time), then the end odometer, the fuel level, a 24-item checklist (inside the bus, how the bus ran, walk-around, wheelchair lift, parking the bus), anything left on the bus, and the sign-off. The Post-trip tab, the Home page and the end of each route page show which of today's runs still need one.
- **Look back at past pre-trips and post-trips**: each one shows its defects up top, and both the list and a single inspection can be printed or downloaded as a PDF.
- **Bid on routes for the year** (when dispatch opens a route bid, a card on Home and Routes leads to it): every route up for bid with its runs, report and finish times, bus, school, stops, riders, miles and about how long it takes a day. The driver adds the routes they want to their list, puts them in order (best first) and saves; they can change the list until bidding closes. The page says where they come in seniority order and when bidding closes. Once dispatch awards the routes, it shows what they got and who got each route.
- **Sign up for extra trips** (the **Trips** tab): field trips, games and other trips dispatch posts, each with the day, report, leave and back times, where to pick up, where it goes, how many passengers, how many drivers it needs, who's driving and which buses it has. The first drivers to sign up drive the trip; after that a driver goes on **standby** and moves up when a driver drops out. Drivers can drop out until sign-up closes, then they call dispatch. A trip that overlaps one of their own runs that day (or another trip they're on) is flagged before and after they sign up. Home shows their next trip, trips that still need drivers, and any trip of theirs that was cancelled. Trips they drove in the last 60 days are listed at the bottom.
- **Call out** or **ask for time off** (buttons at the top of Home): calling out is for today or the next few days, counts at once, and tells dispatch; time off is for days further ahead, and dispatch answers it. Either can be the whole day, the morning or the afternoon. The driver sees who has each of their runs, and can take it back until someone else has one. With a run in the next two hours, the page says to phone dispatch as well,
- **See their rider roster** (the **Roster** tab): a spreadsheet of the students on each route line, in stop order (click a column heading to sort; the name column stays put when you scroll sideways), with grade, notes (allergies, "adult must meet the bus", wheelchair) and a tap-to-call guardian number. On today's route page each stop lists its riders, and the driver marks each one **Rode** or **Absent** (tap again to clear), with a running count at the top.
- **See which buses go to which school** (**Buses by school**, on the Roster tab): the board dispatch keeps, a column for each school with its buses. Their own bus is marked in green wherever it goes, with a line at the top saying which schools it goes to. **Print** prints the board.
- **Read the driver handbook** (the **Handbook** tab): the garage's own rules, phone numbers and what-to-do-ifs, written by dispatch. A contents list jumps to any section, the search box narrows it to the sections that mention a word, phone numbers are tap-to-call, and **Print** prints the whole thing. Drivers tell dispatch they've read it with one button; when dispatch changes it, a card on Home and on the page asks them to read it again.

Admins (the transportation office) sign in to the same address and get the **admin pages** instead:

- **Overview**: today's runs with each driver's pre-trip and post-trip status, buses out of service, and recent defects. A red alert appears when a run is more than 20 minutes past its finish time with no child check recorded. Runs changed for today (a sub driver, a spare bus, a note) are marked.
- **Routes**: the routes for the school year. Each route is set up once and runs Monday to Friday on every school day. **New route** and **Edit** open the route editor: click the map to add a stop (it snaps to the street corner and names itself from the map, like `Hayes St & Fillmore St` or `284 Court St`), or type an address like `10 Kendall Rd` under **Add a stop by address**, or zoom in and click a numbered house, and the stop goes on the street in front of it. Drag stops to move them, reorder them, set times, house numbers, riders and notes, and pick the usual driver, bus, school and bus lot. The line and the distance follow the streets as you edit. **Reverse** turns a morning run into the afternoon one. A change in the editor is for the whole year; **Delete** removes the route for the year (past inspections and rider marks are kept).
- **School calendar** (from the Routes page): the first and last day of school and the days off (holidays, breaks, workshop days), each a single day or a range with a name. Month grids show every school day, day off and weekend as you type, with the number of school days. No route runs on a day off, a weekend, or outside the school year. Until it's set, every weekday counts as a school day.
- **Route bid** (from the Routes page): drivers bid on routes for the school year, or on a route that opened up. Give the bid a name and a closing day and time, and tick the routes that are up for bid. A route here is a route line, its AM and PM runs together. Each driver ranks the routes they want. When bidding closes, drivers are taken in **seniority order** (the earliest seniority date first, set on People), and each gets the highest route on their list that no one before them got. A route nobody won stays with its driver, unless that driver won another one. While bidding is open, the page shows the results so far, how many bids each route has, and every driver's list. You can move the closing time, close bidding early or cancel the bid. Once it closes, check the results and change any route's driver if you need to. It warns when one driver would get two routes. Then **Award routes**: each route gets its new driver from today on, and drivers see the results. A sub day booked for a driver on the route they just won goes back to a normal day. After that you can start the next bid.
- **Trips**: post field trips, games and other extra trips. Give each one the group or event, where it goes, where to pick up, the day, report, leave and back times, how many passengers, how many drivers it needs, its buses, when sign-up closes (it starts as the day before at 3 PM; with no day, sign-up stays open until the trip leaves) and notes for drivers. Drivers see it on their Trips tab right away. The list shows every upcoming trip with who's driving, which still need drivers, how many are on standby, and a red **Overlap** chip when a driver has a run or another trip at the same time. Open a trip to change it or to set who drives: move drivers up and down, remove them, or add any driver, even after sign-up closes. The first drivers on the list drive and the rest wait on standby in that order; changes save right away. Lowering the number of drivers needed moves the last ones to standby. **Place on map**, under **Going to**, opens the Bartlett map: click where the trip goes, or drag the pin. If what you typed is a place on the map (`Bartlett High School`) or a house's address, the pin starts there, and with nothing typed the spot you click names the destination. The pick-up can go on the map the same way. **Directions**, on the trip and on the driver's Trips tab, is a page to print: times, buses, drivers, notes, a map and the turn-by-turn drive from the bus lot to the pick-up and on to where the trip goes. Tick **Way back** for the drive home. Drivers also get a **Show on map** button. **Buses** on the trip form picks from the fleet, as many as the trip needs: the list says which are free at the trip's day and times, which are busy and with what, and which are out of service. You can still put a busy bus on; it shows a red chip until you sort it out. Buses belong to the trip, not to a driver, and drivers see them on their Trips tab. A bus on an upcoming trip can't be deleted from the fleet. **Cancel this trip** keeps it (drivers who signed up see it was cancelled) and **Put the trip back** undoes it. The Overview shows trips in the next two weeks that still need drivers.
- **Roster**, in these parts:
  - **Buses and drivers**: every run on a day with a driver and a bus picker and a note for that day (changes save as you pick). **A change here is for that day only**: a sub driver, a spare bus or a note changes just that day's run, and the route keeps its usual driver and bus for the rest of the year. Changed runs are marked with the usual driver or bus, and **Back to usual** undoes the day's change. It flags a run on a bus that's out of service and offers a bus that's free at that time, and flags the same driver or bus on two runs that overlap. Panels show what each bus and driver is doing that day, including spares and drivers who are off.
  - **Students**: the rider roster as an editable spreadsheet: name, grade, school, route line, stop, guardian and phone, the "adult must meet the bus" and wheelchair flags, and notes. Click a cell and type; each change saves when you leave the cell (the row number flashes green, or turns red with the reason if it didn't save). Enter moves down, the arrow keys move up and down, Tab moves right, and Esc undoes the cell you're in. Type a name in the last row to add a student, and use the ✕ at the end of a row to remove one. A red stop cell means a student is on a route but still needs a stop. **Download CSV** saves the rows you're looking at for Excel or Google Sheets, and **Paste from a spreadsheet** adds students from rows copied out of one (columns in the same order as the sheet; only the name is required). Students belong to a **route line**, a route's name without AM or PM (Route 14 AM and Route 14 PM are both "Route 14"), so one roster covers both runs every day.
  - **Buses by school**: which buses go to which school, laid out like a spreadsheet: a column for each school with a bus in each cell, and the driver too if you like (`59 Matt`). Click a cell and type; changes save when you leave the cell. Enter and the arrow keys move up and down a column. **Add a school** adds a column; the arrows above a school move its column left or right, and the ✕ takes it off the board. Tick **All buses** for a school every bus goes to (it shows as one big **All buses go here** cell), and list any buses that don't go there under it (`51` shows as **51 does not go here**). A bus listed twice in one column turns amber. You can paste a column, or a block of several schools' columns, copied from Excel or Google Sheets (blank spacer columns and a row of school names are left out). If someone else saved the board after you opened it, your save is refused with a message to reload, so no one's changes get overwritten. Drivers see the board on their Roster tab, with their own bus marked. **Print view** opens the board as drivers see it, with a **Print** button.
  - **Time off**: who called out, who asked for days off, and the runs that need a driver. Each run lists the drivers who are free at that time first, then the ones who have something else on (it asks before giving them the run), and leaves out anyone who is off. **Assign** gives the run to that driver for its day only; **Assign all** gives every run to one driver who is free for all of them. A request says how many runs it would leave and who else is off then, before you **Approve** or **Decline** it. **A driver phoned in** puts in a call-out or time off for someone who called. **Back to work** cancels it and gives the runs back. A sub who calls out puts the run back on the list. The Roster tab shows how many runs and requests are waiting, and a message pops up within a minute when a driver calls out while the portal is open. The day's roster and extra trips flag anyone who is off.
- **Bus roster**: a spreadsheet with one row per bus for any day: make and model, status, its AM and PM runs with their drivers, any other runs, and a check column. Like the roster board, moving a run or changing its driver here is for that day only; cells that differ from the route's usual bus or driver are marked **this day**. Set each bus to **Spare** or **On runs** in its Status cell (saved with the bus; a bus that was never set counts as on runs on days it has runs). Out of service comes from the shop and shows with its reason. A spare that's covering a run gets a note, and a bus on runs with no runs that day gets a warning. Pick a driver in a cell to change who drives that run. Pick a run in a bus's AM or PM cell to move that run onto this bus; if the bus already had a run there, the two buses swap runs. It flags a bus that's out of service but still on a run (with a button to move its runs to a free spare), two runs on one bus that overlap, and a driver on two runs at once. To add a bus, type its number in the empty last row (`14` becomes `Bus 14`), optionally with its year, make and model, choose **Spare** or **On runs**, and press Enter or **Add bus**. Pick an AM and PM run in that row too, and the new bus is put straight on them (picking a run sets it to On runs). It joins the same fleet as the shop's Buses page. To delete a bus, use the ✕ beside its number and confirm. It comes off the bus roster, the shop's Buses page and every bus list, but its past runs, inspections and work orders keep its number. A bus that is still the usual bus on a route, or is booked for a run from today on, can't be deleted until those are moved to another bus. Adding a deleted bus again in the last row brings it back. To bring in a whole list of buses, use **Paste from a spreadsheet**: copy the rows in Excel or Google Sheets and paste them, or choose a CSV file (save an Excel file as CSV first). With a header row, columns are matched by name: Bus (or Unit / Vehicle / Bus #), Year, Make, Model (or one Make / model column) Status (Spare or On runs), Passengers, Plate and VIN; other columns are left out and listed. Without a header the order is Bus, Year, Make, Model, Status. `14`, `#14` and `Unit 14` all become Bus 14. A preview shows what each row will do before anything is saved: new buses are added, and buses already in the fleet get the details pasted (blank cells change nothing). Rows with no bus number, a bus listed twice, or a year outside 1950 to two years from now are skipped or left out with a note. A CSV downloaded from this page pastes back in as it is. Sort by bus, make and model, or status, show only buses on runs, spares or out of service, and **Download CSV** for Excel or Google Sheets. Below the sheet is a list of drivers with no runs that day. **Bus cards**, at the top, shows the fleet as a card a bus instead: year, make and model, passengers, plate or unit number, VIN, its usual driver, odometer, last inspection and whether it passed. Each card says **Operational**, **Needs repair** (an open work order no one has started), **In maintenance** (a work order the shop is working on or has parts coming for) or **Out of service**, and the buttons above show only one of those. **Edit** on a card fills in its details. **Print roster** prints the fleet as cards or as a table, and **Print** on a card prints that bus alone.
- **People**: add drivers, mechanics and admins, change names and roles, set drivers' seniority dates (for route bids), reset passwords, remove people.
- **Employee Handbook** (a button on the People page): write what drivers see on their Handbook tab, a section at a time: a heading and its text. The arrows move a section up or down, **Delete** takes it off, and **Add section** puts a new one at the end. Changes save as you go, when you click away from a box. Text is plain: a blank line starts a paragraph, a line starting with `-` is a bullet and `1.` a numbered step, and phone numbers become tap-to-call links. The page shows how many drivers have read the handbook as it stands now, and when each of them last said so. If someone else saved while you had it open, your save is refused with a message to reload, so no one's changes get overwritten.
- **Inspections**: every driver's pre-trips and post-trips, filtered by kind, by driver, or to just the ones with defects. **Print** and **Download PDF** carry whatever the filters leave on the page.
- **City map** (a button on the Routes page): the city map with any of the year's routes on it.
- **Overlap check** (a button on the Routes page): every route line of a day drawn on the city map in its own colour, to make sure two buses aren't covering the same area. A line is a route without AM or PM, so Route 14 AM and PM are one line and aren't compared with each other. The list beside the map shows each pair of lines that **share a stop** (within 30 m, or the same name), **share a street** (how far, and which streets), or where one line **drives past** another line's stop. Only the part of a run where the bus picks up or drops off counts, from its first street stop to its last. The drive out from the lot and in to school (dashed on the map) isn't counted, and neither are the avenues and the beltway, since every bus uses them. Shared streets and stops are marked in red; pick an overlap to zoom to it with just those two lines, and tick lines on and off to compare any of them.

The **shop** (mechanics) signs in to the same address and gets the shop pages:

- **Work orders**: every defect a driver marks on a pre-trip or post-trip becomes a work order on its own, with the driver's note and a link to the inspection. If the same problem is reported again on the same bus while its order is still open, the report is added to that order instead of making a new one. Orders move through **New → In progress → Waiting on parts → Fixed**, with notes, an assignee, priority (urgent when the driver said the bus isn't safe), and a full history. The shop can also add its own orders, such as scheduled service. The list and each order print, or download as a PDF.
- **Buses**: every bus with its make, model and year, service status, open and urgent work orders, and last inspection (with the latest odometer). **Add bus** puts a new bus in the fleet (typing just `31` makes it Bus 31), and **Edit details** changes a bus's make, model and year. The form suggests common school bus makes and that make's models, but anything can be typed. A bus's number can't be changed, because routes and inspections use it. Drivers see their bus's make and model on the route page, and admins see them on the roster board. When a driver answers "not safe", the bus goes **out of service** automatically. It stays out until the shop returns it to service, and the shop can also take a bus out itself, with a reason. The whole list prints or downloads as a PDF, with each bus's reason, open orders and last inspection.
- Drivers see a red warning on their Home page and pre-trip form when their bus is out of service. Admins see the count on the Overview, a flag on any of today's runs that uses that bus, and a **Shop** tab with the same pages as the shop.

It works on phones (bottom tab bar, big buttons) and follows the device's light/dark setting.

## Start it

Double-click **`start.cmd`**. It starts the server and opens http://localhost:8080 in your browser. Keep the black window open while you use the portal; close it (or press Ctrl+C) to stop.

From a terminal instead:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File server.ps1
```

Add `-Port 8090` if something else is already using port 8080, or `-Open` to open the browser automatically.

Nothing needs installing: the server runs on the Windows PowerShell that comes with Windows.

## Demo sign-ins

The first time it runs, the server creates demo data in the `data` folder:

| Username   | Password       | Who                   | What they see                                                                          |
|------------|----------------|-----------------------|----------------------------------------------------------------------------------------|
| `mrivera`  | `Rivera#214`   | Maria Rivera, driver  | Route 14 on Bus 14: Collinsville to Bartlett Intermediate School, from the Schools Transportation Office |
| `tcole`    | `Cole#187`     | Tom Cole, driver      | Route 7 on Bus 7 (wheelchair lift): Elm St and Pine St to Bartlett High School, from the Schools Transportation Office |
| `dispatch` | `Dispatch#100` | Kim Lee, admin        | The admin pages, including the shop                                                     |
| `shop`     | `Shop#2026`    | Sam Ortiz, mechanic   | The shop pages: 4 work orders to start with, and Bus 22 out of service waiting on a transmission |

Each driver has an AM and a PM route for the school year, and a seniority date (Tom's is earlier, so he bids first). There's no school calendar yet, so they run every weekday until you set one. The last school day before the data was created has pre-trips, post-trips and rider marks, and the next two school days have notes from dispatch. There are three extra trips: a basketball game in two days that needs two drivers (Tom signed up, and it overlaps his PM run), a field trip next week with no one on it yet, and a past chess tournament that Maria drove. Maria has a request for three days off in two weeks, waiting for an answer. The **Buses by school** board has three schools: every bus but 22 goes to the high school, and the other two list their buses with the drivers. The **bus lot** has two rows, with Bus 7 and Bus 14 parked and Bus 22 without a spot. The **driver handbook** has eight starter sections (who to call, calling in sick, railroad crossings, snow days and so on) that say in the first one that they're demo text to replace; Tom has marked it read and Maria hasn't. To start over with fresh demo data, stop the server, delete the `data` folder, and start it again.

## The map

The map is your **Bartlett street map** (Bartlett, Massachusetts, V12.6.26, the build of 22 December 2026), copied into `public\map\`. That build names 364 streets and numbers 5,864 houses. The game has no house numbers, and 95 of the street names have no sign in the game: they were made up for the map, and are the streets marked `"x": 1` in `bartlett.json`.

- `public\map\t\` has the terrain tiles: 5 zoom levels, up to 2 pixels per metre, the same as the street map's own.
- `public\map\bartlett.json` has the streets and their house numbers, every road's centreline, places, route signs and area names. It is the `const D = {...}` data in the street map's `index.html`, copied as it is.
- `public\map.js` draws them, plus the route on top. It also names spots: a place near its sign (such as Bartlett High School), a street corner (`Elm St & Pine St`) or a street. House numbers show once you zoom in close; point at a house, or tap it on a phone, for its address.
- `public\roads.js` finds the drive between stops along the road centrelines in `bartlett.json`. It needs no build step.
- `public\directions.js` walks that drive, names the street under each piece of it and reads the corners as turns.

If you change the street map, the portal keeps showing its old copy until you update it. The easiest way is to zip the `Bartlett_Street_Map` folder your map tools build, give it to Claude and ask it to "update the map": it copies the tiles and the street data out of it and stamps the tiles. By hand: copy the new tiles and data over these files, then stamp the tiles:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\stamp-tiles.ps1
```

That writes a fingerprint of the tiles into `public\map\tiles.json`. Browsers keep map tiles for a day, but the map asks for them with that fingerprint, so everyone gets the new tiles on their next page load. Check the routes afterwards: a stop or bus lot whose street moved may need dragging back onto a road.

Positions are Rigs of Rods coordinates in metres, used as they are: **x** is RoR x (growing to the right) and **y** is RoR z (growing downwards), like the in-game map. The server only accepts spots inside the Bartlett map. Point at any spot on the portal's map and the bottom-left corner shows the street and the coordinates, for example `Moss Woods Dr · RoR x 7552, z 6060`.

The portal moved from the Neo Querétaro map to Bartlett on 6 December 2026. Routes, stop names, times and riders were kept, but the old stop and bus lot positions were cleared, because they were Neo Querétaro spots. Those stops show **Not on the map yet** in the route editor until they are placed again, and the bus lot needs picking again (the Schools Transportation Office is the default for new routes). The Neo Querétaro map, the old code and the old data are in `backups\map-before-bartlett-2026-12-06\`.

## Using it for real

**Name and logo.** The portal calls itself **Driver Portal** until you say otherwise. Sign in as an admin and open **People → Portal settings** (`#/admin/settings`): type your district's name, choose a logo, and press Save. Both go everywhere the portal names itself — the bar at the top, the sign-in page, the browser tab and its icon, the heading on every route sheet, and the masthead of every downloaded PDF. The page shows how the tab bar and the sign-in card will look before you save.

Pick any PNG, JPEG or GIF (drag it onto the page, or use **Choose an image**). The browser draws it onto a canvas and sends one square PNG of at most 256 pixels, so the file stays small, nothing the original carried with it goes along, and the server stores only one kind of image. A square logo with a transparent background looks best, because it sits on a dark bar at the top and on white paper. **Remove logo** goes back to the bus icon, and an empty name back to Driver Portal. It's kept in `data\branding.json` — one file, so it travels with your data.

**People.** Sign in as an admin and use the **People** page to add drivers, mechanics (role: shop) and admins, reset passwords and remove people. Then remove the demo accounts there too (sign in as your own admin first, because you can't remove yourself).

To make the first admin account from a terminal (or to reset a password if every admin is locked out):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File add-driver.ps1 -Username jsmith -Name "Jane Smith" -Role admin
```

You'll be asked for the password twice. Only a salted PBKDF2 hash is stored, in `data\users.json`.

**School calendar.** Before the school year starts, open **Routes → School calendar** and set the first and last day of school and the days off. Routes run Monday to Friday on every school day in between.

**Route sheets.** On the admin **Routes** tab, **Route sheets** prints every route, one sheet to a page; a single route's sheet is on its edit page under **Route sheet**. A sheet carries the driver, bus, school, lot, times, the map and every stop in order with its time, house number, riders, notes and RoR coordinates, so a sub driver can drive the route without the portal in front of them. The house number is whatever you put in the stop's **House no.** box: one number, several (`6, 10`) or a whole address. It doesn't change the stop's name, because students are matched to their stop by name. Two boxes add to it. **Rider names** puts each stop's riders under it with their grade, guardian and phone; leave it off and no student's name is printed. **Directions** adds the turn-by-turn drive on a page of its own after each sheet. The map on paper is the one on screen, so pan and zoom it first if you want a closer view.

**Turn-by-turn directions.** A driver's route page has them, under **Turn-by-turn directions** below the map: the whole drive read as turns — "Turn left onto Elm St · 0.3 mi" — with a line at each stop in order, so a driver can follow the run off paper. They come from the same road network the map draws the route with, so they follow the streets and change with the stops. Printing the route page prints them with it; dispatch gets the same list on a route sheet by ticking **Directions**. A stretch of road the map has no name for is still counted and turned at, just not named.

**Printing a report, or saving it as a PDF.** Pre-trips, post-trips, work orders and the shop's bus list each have **Print** and **Download PDF**, on the list and on the single record. Print uses the browser's own dialog and a paper layout: no tabs, no buttons, no filter boxes. Download PDF writes the file in the browser — nothing is sent anywhere, and it works offline — and it carries exactly what is on the screen, so a list filtered to one driver, one bus or only the urgent orders downloads filtered, with the filter named under the title. A single inspection comes out as the verdict, the facts, the defects with the work order each became, the remarks and all 54 items by section; a work order comes out with its history and a line to sign off on. Files are named for what they hold: `pretrip-PT-261209-1042.pdf`, `work-orders-2026-12-11.pdf`.

**Route bid.** First set each driver's seniority date on **People** (drivers without one bid after everyone who has one, by name). Then open **Routes → Route bid**, name the bid, pick when it closes and which routes are up for bid, and open bidding. Once it closes, check the results and award the routes. Awarding changes the routes' usual drivers right away, so award when the new assignments should start. The bid is kept in `data\bid.json`:

```json
{
  "id": "BID-1A2B3C", "title": "2027-28 school year", "status": "open",
  "closesAt": "2027-08-20T15:00:00-04:00",
  "lines": [{ "line": "Route 14", "routeIds": ["RT-1A2B3C", "RT-4D5E6F"] }],
  "picks": [{ "username": "mrivera", "lines": ["Route 7", "Route 14"], "at": "2027-08-16T09:12:00-04:00" }]
}
```

Once awarded, it also has `awards` (each line's new driver, who had it before, and why: `bid` with the choice number, `kept`, or `dispatch`), the seniority `order` used, and `awardedAt` and `awardedBy`. Starting the next bid moves the last one to `data\bid-history.json`, and a cancelled bid goes there too. A driver's seniority date is `seniority` (`yyyy-MM-dd`) in `data\users.json`.

**Extra trips.** Post them on the admin **Trips** tab. Sign-up is first come, first served: the first drivers to sign up drive, and the rest wait on standby in the order they signed up. The trip times are the district's local time, the same as the server's clock (on a VPS, set Windows to your time zone). Trips are kept in `data\trips.json`, one entry per trip:

```json
{
  "id": "TR-1A2B3C", "title": "BHS Varsity Basketball", "destination": "Lewiston High School",
  "pickup": "Bartlett High School, gym door", "date": "2026-12-10",
  "reportTime": "14:30", "departTime": "15:00", "returnTime": "21:30", "drivers": 2, "passengers": 45, "buses": ["Bus 7", "Bus 14"],
  "spot": { "x": 7432.1, "y": 5278.4 }, "pickupSpot": null,
  "closesAt": "2026-12-09T15:00:00-05:00", "notes": "Two buses.", "status": "open",
  "signups": [{ "username": "tcole", "at": "2026-12-08T16:00:00-05:00", "by": "" }]
}
```

`signups` is in order: the first `drivers` of them drive and the rest are on standby. `by` is empty when the driver signed up themselves, or the name of the admin who added them. `passengers` is `null` when the count isn't known. `spot` is where it goes on the map and `pickupSpot` where it picks up, in RoR coordinates, or `null` when it hasn't been placed. An empty `closesAt` keeps sign-up open until the trip leaves. A cancelled trip has `"status": "cancelled"` with `cancelledAt` and `cancelledBy`. Past trips stay in the file.

**Buses by school.** Fill it in on the admin Roster tab under **Buses by school**. The quickest way to bring over a sheet you already have: add the schools in the same order as your sheet, then copy the bus columns in Google Sheets or Excel (the school names on top can come too) and paste them into the first cell of the first school that lists buses. Each column goes to the next school that lists buses, skipping all-buses schools, and blank spacer columns are left out. The board is kept in `data\schoolbuses.json`:

```json
{
  "schools": [
    { "name": "Cony High School", "all": true, "except": ["51"], "cells": [] },
    { "name": "Farrington Elementary School", "all": false, "except": [], "cells": ["58", "59 Matt", "85"] }
  ],
  "rev": 12, "updatedAt": "2026-12-10T07:15:00-05:00", "updatedBy": "Kim Lee"
}
```

A cell is free text up to 60 characters; the number it starts with is the bus (so `59 Matt`, `Bus 59` and `59` are all bus 59 when a driver's bus is marked). `rev` goes up by one on every save. No file means an empty board.

**Bus lot.** Which bus parks in which spot. Set it up on the admin Roster tab under **Bus lot**: the first time, it offers the two rows painted for buses behind the Schools Transportation Office on the map (20 along the back, 10 in front), or make your own rows. A row has a name, what its first spot is called (`21`, `A1`) and how many spots it has. Click a spot and type a bus number (Enter moves to the next spot), or click a bus in the list of buses without a spot and then click where it goes. A bus is only ever in one spot, so putting it somewhere else moves it. Other words work too, like `Fuel truck`. Changes save as you go. Drivers see their bus's spot on their route cards and route page, and the whole lot under **Roster > Bus lot**; the shop has it from **Buses**. The lot is kept in `data\lot.json`:

```json
{
  "rows": [{ "name": "Front row", "first": "21", "spots": ["Bus 14", "", "Fuel truck"] }],
  "rev": 4, "updatedAt": "2026-12-22T07:15:00-05:00", "updatedBy": "Kim Lee"
}
```

A bus deleted from the fleet leaves its spot empty. No file means no lot yet.

**Time off and call-outs** are in `data\timeoff.json`, one entry each:

```json
{
  "id": "TO-5E6F7A", "kind": "callout", "username": "mrivera", "from": "2026-12-24", "to": "2026-12-24",
  "part": "AM", "reason": "Sick", "note": "", "status": "approved", "at": "2026-12-23T18:05:00-05:00", "by": "",
  "decidedAt": "", "decidedBy": "", "reply": "", "cancelledAt": "", "cancelledBy": "",
  "fills": [{ "run": "RT-14AM-20261224", "to": "tcole" }]
}
```

`kind` is `timeoff` or `callout`, `part` is `AM`, `PM` or empty for all day, and `status` is `waiting`, `approved`, `declined` or `cancelled` (a call-out is approved from the start). `by` is empty when the driver put it in. Giving a run to someone else is a change for that day in `data\daychanges.json`, the same as on the Roster board; `fills` remembers which ones, so they can go back. Reasons are only shown to dispatch and the driver.

**Employee Handbook.** Write it on the admin **People** page under **Employee Handbook**. It's kept in `data\handbook.json`:

```json
{
  "sections": [
    { "id": "HB-A1B2C3", "title": "Who to call", "body": "- Dispatch: (207) 555-0100\n- Garage: (207) 555-0120" }
  ],
  "rev": 4, "updatedAt": "2026-12-10T07:15:00-05:00", "updatedBy": "Kim Lee"
}
```

`rev` goes up by one on every save, so a page that was open before someone else's save is turned down instead of overwriting it. A `body` is plain text, as typed. When a driver says they've read it, that goes in `data\handbook-read.json` as `{ "username", "rev", "at" }`, one record per person; a save with a new `rev` is what makes the portal ask them again.

**Routes.** Use the admin **Routes** page. Behind it, routes live in `data\routes.json`, and you can also edit that file directly if you prefer. Each one is a single run (`AM` or `PM`) for its usual driver (`username`) and bus, for the whole school year; it has no date. Changes show up on the drivers' next page load; no restart needed.

```json
{
  "id": "RT-1A2B3C",
  "username": "mrivera",
  "name": "Route 14 AM",
  "run": "AM",
  "vehicle": "Bus 14",
  "school": "Bartlett Intermediate School",
  "reportTime": "06:30",
  "departTime": "06:40",
  "endTime": "07:45",
  "estMiles": 3,
  "depot": { "name": "Schools Transportation Office", "x": 8697.9, "y": 4436.1 },
  "dispatcher": { "name": "Transportation office", "phone": "555-0100" },
  "notes": "Anything the driver should know before leaving.",
  "stops": [
    { "seq": 1, "type": "Pickup", "name": "Camp Ave & Gateway Rd", "time": "06:52", "riders": 3, "notes": "", "x": 5663.5, "y": 3741.5 },
    { "seq": 2, "type": "School", "name": "Bartlett Intermediate School", "time": "07:30", "riders": 0, "notes": "Unload at the front loop.", "x": 4696.2, "y": 4198.6 }
  ]
}
```

- `type` is `Pickup`, `Drop-off` or `School`.
- Times are 24-hour `HH:mm`.
- `x` and `y` are map coordinates (see above). A stop without them still shows in the list, just not on the map.
- On an AM run the map line starts at the `depot`; on a PM run it ends there.
- Route IDs may use letters, numbers and dashes, and must not end in a dash and eight digits.

**One day's run** of a route has the route's ID and the date: `RT-1A2B3C-20261207` is Route 14 AM on 7 December 2026. Pre-trips, post-trips and rider marks use these run IDs. A change for one day (from the roster pages) is saved in `data\daychanges.json`, one entry per route and day: `{ "routeId", "date", "username", "vehicle", "note", "by", "at" }`, where an empty `username` or `vehicle` means the route's usual one. The school calendar is `data\calendar.json`: `{ "first": "2026-09-08", "last": "2027-06-11", "off": [{ "from": "2026-12-21", "to": "2027-01-01", "label": "Winter break" }] }`.

**Routes made before year routes.** Until 7 December 2026 every route was one run on one date. `tools\convert-to-year-routes.ps1` turns those into year routes (stop the server first): routes with the same name become one route, using the newest day's copy; a weekday with another driver or bus becomes a day change, and dispatch notes that differed from day to day become notes for their own day. Pre-trips, post-trips and rider marks are pointed at the new run IDs. The server prints a reminder at start-up if `routes.json` still has dated routes. This portal's routes were converted on 7 December 2026; the data from before is in `backups\before-year-routes-2026-12-07\`.

**Checklists.** Edit `config\checklist.json` (pre-trip) or `config\posttrip.json` (post-trip) to add, remove or rename items. A section marked `"optional": true` gets an N/A button (as the Wheelchair lift sections have). The child check, fuel level and odometer are always part of the post-trip.

**The portal's own name and logo** are in `data\branding.json`: `{ "name", "logo", "updatedAt", "updatedBy" }`. `logo` is a `data:image/png;base64,...` URL, and the server takes nothing else, so no file an admin picks is ever served back as-is. Delete the file to go back to Driver Portal and the bus icon.

**Submitted inspections** are saved in `data\pretrips.json` and `data\posttrips.json`. Work orders are in `data\workorders.json`, and the buses (make, model, year, `seats`, `plate`, `vin`, and whether they're in service) are in `data\fleet.json`. Students are in `data\students.json`, and drivers' Rode/Absent marks in `data\ridermarks.json` (one per student per run). A bus typed as just a number, like `14`, is saved as `Bus 14`, so it's the same bus everywhere.

## Put it online (Windows Server VPS)

The portal's server needs Windows, so host it on a Windows Server VPS. Most providers offer one (Azure, AWS Lightsail, Vultr and others), and it costs more than a Linux plan because of the Windows license. **Caddy**, a free web server, sits in front of the portal: it gets and renews the HTTPS certificate and passes requests to the portal, which only listens on the server itself.

You need:
- a Windows Server VPS and its public IP address
- a domain or subdomain you control, for example `portal.yourdistrict.org`

**1. Point your domain at the server.** In your domain's DNS settings, add an **A record** for the name you picked (for example `portal`) with the server's public IP. In the hosting provider's firewall settings (often called a security group or network rules), allow inbound **TCP 80 and 443**. Leave 8080 closed.

**2. Package the portal on your PC.** In PowerShell, from the Portal folder:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\make-package.ps1
```

That writes `DriverPortal.zip`. To bring your current people, routes, students and buses along, stop the portal first and add `-IncludeData`.

**3. Copy it to the server.** Connect with Remote Desktop, then copy and paste the zip into the server window. Unzip it to `C:\DriverPortal`.

**4. Get Caddy.** On the server, download **Caddy for Windows amd64** from https://caddyserver.com/download and save it as `C:\DriverPortal\deploy\caddy.exe`.

**5. Install.** Open PowerShell **as administrator** on the server and run:

```powershell
cd C:\DriverPortal
```

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\install-windows-server.ps1 -Domain portal.yourdistrict.org -Empty
```

- `-Empty` starts with no demo data and asks you for your admin account. Leave it out if you copied your data in step 2.
- Add `-Email you@example.com` to get certificate notices.
- Add `-DryRun` first if you want to see what it will do without changing anything.

The installer:
- writes `deploy\Caddyfile`
- sets up the portal and Caddy to start when the server boots, and restarts them if they stop
- backs up the `data` folder every night at 2:00 into `backups\`, keeping 30
- opens ports 80 and 443 in Windows Firewall, then starts everything

**6. Open `https://portal.yourdistrict.org`.** The first visit can take a minute while Caddy gets the certificate. Sign in as your admin, then add your people on the People page.

**More than one portal on the same server.** One Caddy holds the certificates and ports 80 and 443; behind it, as many portals as you like, each in its own folder with its own `data`, on its own port and its own domain. Point the second domain's A record at the same server, then, in an administrator PowerShell in the folder of the portal already running:

```powershell
cd C:\DriverPortal
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\new-portal.ps1 -Name Northside -Domain northside.yourdistrict.org
```

That copies the code (not the data, backups or logs) to `C:\DriverPortal-Northside`, asks you for the new portal's first admin account, puts its block in the shared `Caddyfile`, registers its tasks and starts it. Add `-DryRun` to see what it would do first, `-Demo` to start it with the demo data instead of empty, `-Path` to put it somewhere else, `-Port` to pin its local port (otherwise it takes the next free one).

The portals share nothing but Caddy: separate accounts, separate routes, separate inspections, separate name and logo, separate nightly backups. A sign-in on one is not a sign-in on the other. Each copy takes about 22 MB of disk.

Each portal's scheduled tasks are named after it - `Driver Portal Northside` and `Driver Portal Northside Backup`, while the first one keeps the plain `Driver Portal` - so every command below takes the name of the portal you mean:

```powershell
Stop-ScheduledTask 'Driver Portal Northside'; Start-ScheduledTask 'Driver Portal Northside'
cd C:\DriverPortal-Northside
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\update-from-github.ps1 -Name Northside
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\uninstall-windows-server.ps1 -Name Northside
```

Updating one portal leaves the others alone, and so does removing one: the uninstaller takes out that portal's tasks and its block in the `Caddyfile` and leaves Caddy and the firewall rules for the portals still there. Caddy's task and the firewall rules go only when the last portal does.

**Updating the portal, the short way:** on the server, in an administrator PowerShell:

```
cd C:\DriverPortal
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\update-from-github.ps1
```

It asks GitHub which commit `main` is on, stops if this server is already on it, downloads that
exact commit, zips the code it is about to replace into `backups\`, stops the task, copies the new
files in, writes `version.txt`, starts the task again and waits for the portal to answer. It never
touches `data`, `backups` or `logs`, and in `deploy` it replaces only the `.ps1` files, so
`caddy.exe` and your `Caddyfile` stay put. Add `-DryRun` to see what it would do first, `-Force` to
put the same commit on again, `-Branch` for a branch other than `main`. It only adds and overwrites:
a file dropped from the project stays until you delete it.

**Updating the portal by hand:** on the server, run `Stop-ScheduledTask 'Driver Portal'`. Copy the new files over `C:\DriverPortal`, but don't overwrite `data`, `backups` or `logs`. Then run `Start-ScheduledTask 'Driver Portal'`. Don't skip the stop and start: the pages update as soon as the files are copied, but the server keeps running its old code until it restarts, so new buttons fail with "The portal's server is still running an older version".

**Which build is running:** Portal settings names it, under **This portal** - a date and the short commit it came from, read from `version.txt` beside `server.ps1`. The commit is the part that identifies it: `deploy\make-package.ps1` stamps the date it zipped the folder, because a zip can hold changes that aren't committed, while `deploy\update-from-github.ps1` stamps the commit's own date, so the same commit reads the same on every server it updates. If it isn't the build you copied over, that server doesn't have the new files. The page also compares when the server started with when its newest file was written, and says a restart is due if a file is newer. The same build line is the second line of the server's startup banner, so `Get-Content logs\server.log -Tail 20` says it too, without signing in.

**If something's wrong:**
- `logs\server.log` has the portal's log, and `logs\caddy.log` has Caddy's, including certificate errors.
- If Caddy can't get a certificate, check that the A record points at this server and that ports 80 and 443 are open at the provider.
- `deploy\uninstall-windows-server.ps1` removes that portal's tasks and its block in the `Caddyfile` and leaves your data. Add `-Name <name>` for a portal installed with one. It removes Caddy and the firewall rules only when no other portal is left (or with `-All`).
- To restore a backup: stop the portal, unzip a backup from `backups\` over the `data` folder, and start it again.

## Files

| Path                     | What it is                                               |
|--------------------------|----------------------------------------------------------|
| `start.cmd`              | Double-click launcher                                    |
| `server.ps1`             | Web server: sign-in, sessions, routes and pre-trip API   |
| `lib.ps1`                | Shared helpers (JSON files, password hashing)            |
| `version.txt`            | Which build this is; written into the package, not the checkout |
| `deploy\update-from-github.ps1` | Updates a server from GitHub in one command              |
| `seed.ps1`               | Creates the demo data on first run                       |
| `add-driver.ps1`         | Adds a driver or resets a password                       |
| `config\checklist.json`  | Pre-trip inspection items                                |
| `config\posttrip.json`   | Post-trip inspection items                               |
| `public\`                | The web pages (HTML, CSS, JavaScript)                    |
| `public\admin.js`        | The admin pages                                          |
| `public\routesheet.js`   | Dispatch's printable route sheets: one route, or all of them one to a page |
| `public\shop.js`         | The shop pages: work orders and buses                    |
| `public\roster.js`       | Rosters: the driver's rider roster, and the admin's buses-and-drivers board, student spreadsheet and bus roster |
| `public\fleet.js`        | The Bus roster tab's bus cards, and the fleet roster to print as cards or a table |
| `public\overlap.js`      | The admin's overlap check: every line on the map, and where they share stops or streets |
| `public\trips.js`        | Extra trips: the drivers' Trips tab (sign up, standby, drop out) and the admin's Trips pages (post, change, set who drives, cancel) |
| `public\timeoff.js`      | Time off and call-outs: the drivers' two pages, dispatch's page for filling runs, and the pop-up when someone calls out |
| `public\schoolbuses.js`  | Buses by school: the board everyone sees (with the driver's bus marked, and Print) and the admin's editable board |
| `public\lot.js`          | The bus lot: the page everyone sees (with the driver's spot marked, and Print) and dispatch's page for assigning spots |
| `public\handbook.js`     | The driver handbook: the page drivers read (contents, search, Print, "I've read it") and dispatch's editor |
| `public\settings.js`     | Portal settings: the name and logo an admin sets, and which build is running |
| `public\map.js`, `public\map\` | The Bartlett map: drawing code, tiles and street data |
| `public\roads.js`        | Finds the drive between stops along the roads            |
| `public\directions.js`   | Reads that drive as turn-by-turn directions              |
| `public\pdf.js`          | Writes a PDF, so a report can be downloaded and not only printed |
| `public\reports.js`      | The reports themselves: inspections, work orders and buses, on paper or as a PDF |
| `tools\stamp-tiles.ps1`  | Stamps the map tiles so browsers load new ones after a map update |
| `tools\convert-to-year-routes.ps1` | One-time: turns routes made day by day (with dates) into year routes |
| `deploy\new-portal.ps1`  | Opens another portal on a server that already runs one   |
| `deploy\portal-common.ps1` | Shared by the deploy scripts: portal names and the one Caddyfile they share |
| `deploy\`                | Putting it online: `make-package.ps1`, `install-windows-server.ps1`, `uninstall-windows-server.ps1`, `backup-data.ps1` |
| `data\`                  | People, year routes, day changes, the school calendar, route bids, extra trips, which buses go to which school, the driver handbook, the portal's name and logo, and submitted pre-trips and post-trips (created on first run) |

## Security notes and limits

- Passwords are stored as salted PBKDF2-SHA256 hashes. Sessions use an HttpOnly, SameSite=Strict cookie and last 12 hours (one shift).
- 5 wrong passwords in a row lock that username for 5 minutes.
- Each driver can only see their own routes and inspections. The shop pages and their API are for the shop and admins only, and the admin pages for admins only. Admins can't remove themselves or take away their own admin role, so there is always one left.
- A new password or a removed account signs that person out right away.
- Sign-ins are kept in memory, so restarting the server signs everyone out.
- Route lines take the shortest drive along the roads drawn on the map, with a small preference for bigger roads. The map has no one-way streets or turn rules, so check a route before relying on it.
- **It only listens on this computer (`localhost`).** For drivers to use it from their phones, put it online behind HTTPS (see "Put it online" above), so passwords aren't sent in the clear. Behind HTTPS the sign-in cookie is marked Secure automatically.
- The server handles one request at a time. That's fine for a garage's drivers, mechanics and dispatchers, but not for hundreds of people at once.
