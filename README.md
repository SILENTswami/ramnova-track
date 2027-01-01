# RxTrail

Assign medicines to doctors, link each doctor to the shops their patients buy from, and see from every shop's bill which doctor's medicines are selling.

## Run it

Needs Node.js 20 or newer.

```bash
npm install
npm start
```

Open http://localhost:4180. The first visit asks for the owner's name, email and password, and can fill in sample data to look around. **Settings** clears it.

Everything is saved in `data/rxtrail.db`. **Settings → Download backup** gives one Excel file with all of it.

## How a bill line finds its doctor

A doctor gets a bill line when, on the bill's date, they had **that medicine** assigned *and* were linked to **that shop**.

| On the bill date… | Result |
|---|---|
| exactly one doctor has the medicine and the shop | credited to that doctor |
| two or more do | waits on **Needs decision**: pick one, split it by percentage or units, or say "always" once. Doctors with a past sale of that medicine at that shop come first; names can be removed or added |
| nobody does | listed under **No doctor found** with the reason and the likely doctors |
| the sheet's Doctor column names someone | credited to them; `OTC` marks a counter sale |

Assigning a medicine later re-checks bills already entered. Taking a medicine off a doctor gives two choices: **stop from today**, where earlier bills keep their credit, or **remove completely** for mistakes. Choices made by hand are never overwritten.

## Excel

**Import Excel** reads `.xlsx`, `.xls`, `.csv` and `.xml`. It finds the heading row under any title lines and recognises common headings (Inv No, Party Name, City, Area, Item Name, TR, SCH, Net Amt, Prescriber…). It fills down blank bill number, date and shop cells, skips total rows and reads dates day first. You see a check before anything is saved, including whether the rows add up to the sheet's own total, and a bill import can be undone.

The billing software's "company wise bill no wise sale" export is read whole: city, area, scheme (`9+1`), discount and net rate are kept with each line. A minus amount is a return, saved as `SR-<number>`. Shops with the same name but different account numbers stay separate. Importing a sheet again adds missing addresses and details to bills already entered, without changing amounts or doctors.

Bills and Reports can be filtered by shop, city, area, medicine, scheme, company, and sales or returns; the filters are in the page address and apply to the Excel download.

Each import page can download a blank format. Every list and report downloads as a formatted Excel sheet in the same columns, so a sheet can be edited and imported back.

Names are matched loosely, so `R.K. MEDICAL HALL` = `R K Medical Hall` and `X TAB 10T <Net>` = `X TAB 10T`. Different strengths never match.

## Using it from other devices

By default it only answers on this computer. To use it from phones on the same Wi-Fi, start it with `HOST=0.0.0.0 npm start` and open `http://<this computer's IP>:4180`.

### Online (how it is set up now)

- **App:** Vercel project `rxtrail`, live at https://ramnova-track.vercel.app (the old rxtrail.vercel.app forwards there). `api/index.js` is the server, `vercel.json` routes `/api/…` to it and serves the built screens. Functions run in `bom1` (Mumbai), next to the database.
- **Database:** Turso `rxtrail-db-mumbai` (Mumbai, free Starter plan), added through the Vercel Marketplace, which sets `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` on the project. Turso leaves SQLite's foreign keys off, so every delete in the code removes its own child rows. `npm run test:no-fk` runs the tests that way.
- **First login:** a fresh database asks for the `SETUP_CODE` secret set on Vercel. A copy is in `SETUP-CODE.txt` on the computer that deployed it, and it isn't uploaded anywhere else.
- **Updating:** run `vercel deploy --prod` from this folder after making changes.
- **Upload limit:** Vercel accepts at most 4.5 MB per request, so a sales sheet of more than about 20,000 lines has to be imported in parts. The import page says so.

## For developers

- `server/`: Hono API on Node. `rematch.js` and `shared/match.js` hold the matching rules.
- `shared/sheets.js`: the Excel formats and how they are read; also used by the browser.
- `src/`: React screens, built with Vite.
- `npm test`: matching, splitting, Excel reading, and the API end to end.
