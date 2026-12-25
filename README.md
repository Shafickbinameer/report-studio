# Report Studio

**Design paginated reports visually. Zero runtime dependencies. Works in plain
JS or React.**

![Adding a text box in the designer, saving, and running the report](https://raw.githubusercontent.com/Shafickbinameer/report-studio/main/.github/demo.gif)

**[Try it live on StackBlitz](https://stackblitz.com/github/Shafickbinameer/report-studio/tree/main/examples/demo?file=src%2Fmain.js)**: the viewer and the designer in a Vite app, nothing to install.

You draw the report once in a visual designer — headers, footers, groups,
tables, text, images — and it is saved as a plain JSON file. At runtime your
app feeds that layout its own data and gets back a page-by-page report viewer,
with navigation, zoom, search, print, and PDF, CSV and Excel export.

* **Zero runtime dependencies.** The renderer is plain DOM. No server to run,
  no framework required.
* **Layouts are plain JSON.** Commit them, diff them, load them with `fetch`.
* **React components included**, for both the viewer and the designer.
* **Vite plugin.** One line in `vite.config.js` and your existing dev server
  hosts the designer's save routes.
* **TypeScript types included.**

## Installation

```sh
npm install report-studio
```

Requires Node 18.3 or newer for the designer command. The viewer itself runs in
the browser and needs nothing.

## Designer setup

Start the designer from your project folder:

```sh
npx report-studio design --dir ./reports
```

`--dir` is the folder your reports are read from and saved to. It is created
for you if it does not exist. The command prints a URL and opens a browser
window on it.

Other options:

| Option | Default | What it does |
| --- | --- | --- |
| `--dir <path>` | `./reports` | where report files live |
| `--port <n>` | `5177` | port to listen on |
| `--host <addr>` | `127.0.0.1` | address to bind |
| `--tab` | — | open a normal browser tab instead of an app window |
| `--no-open` | — | do not open a browser at all |

Press `Ctrl+C` to stop it.

Saving a report called *Sales Summary* writes two files into `--dir`:

* `sales-summary.json` — the layout: page size, bands, fields, styles.
* `sales-summary.data.json` — sample data, so the designer has something to
  preview with.

The sample file is written from the layout itself, so it covers everything the
report asks for: a key for every text placeholder, a row array for every table,
and the fields your totals are taken over. Read it as the answer to "what does
my app have to supply?" — it is the shape, filled in with placeholder values.

It is created the first time a report is saved. Later saves only *add* to it,
for anything the layout has asked for since: a new table's rows, a new
placeholder's key, a new image field. Values already in the file, including
real figures you have typed in, are never changed. Your app never reads this
file; it passes its own data to `buildPages`.

### Sample data from an API

To preview with real data instead of placeholders, open **Report data** (the
data button in the toolbar) and choose **Load from API**. Either paste a JSON
response you already have, or give a URL to fetch (GET), with optional request
headers such as `Authorization`.

An optional transform shapes the response into what the report reads — plain
paths, nothing is evaluated:

* **Use the part at** — a root path like `data.results` or `payload.items[0]`.
* **Map to the report's names** — a dataset or key, and the path it comes from:
  `invoiceRows` ← `data.lines`, with field renames inside each row such as
  `qty` ← `quantity`.

The first few rows of the result are previewed as you type, and any path that
does not lead anywhere is named with what was there instead. **Apply** puts the
result in the data box; **Save data** writes it. The URL, root path and mapping
are saved beside the data as `sales-summary.source.json`, so **Reload** can
fetch and transform it again later. Headers are kept in memory only while the
designer is open and are never written to any file.

Most APIs do not let a web page on localhost read their responses (CORS), so
the designer fetches through its own server — `npx report-studio design` or the
Vite plugin — which accepts http and https URLs only, with a 15 second timeout
and a 5 MB limit. Without that server it fetches from the page directly, and if
the API refuses, it says so; paste the response instead.

The designer is a design-time tool. It reads and writes files inside `--dir`
and nowhere else — keep it on localhost and do not run it in production.

### Already using Vite?

Skip the separate command. The plugin mounts the same read-and-write routes in
the dev server you already run:

```js
import { defineConfig } from 'vite';
import { reportStudio } from 'report-studio/vite';

export default defineConfig({
    plugins: [reportStudio({ dir: 'reports' })]
});
```

Dev only, deliberately: it writes files, and mounting that in front of a
production build would be a hole rather than a feature. The CLI stays the
default because it works in any project, Vite or not.

## Preview setup

Two files: an HTML page with one empty element, and a module that fills it.

**index.html**

```html
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Reports</title>

    <!-- the viewer's stylesheet; the report's own styles are included in it -->
    <link rel="stylesheet"
          href="./node_modules/report-studio/src/preview/styles.css">

    <!--
        A browser resolves imports by URL and has no node_modules lookup, so the
        bare name has to be mapped to a path. If you use a bundler (Vite,
        webpack, …) it does this for you: drop the import map and the link
        above, and import the stylesheet by name instead - see below.
    -->
    <script type="importmap">
    {
      "imports": {
        "report-studio": "./node_modules/report-studio/dist/index.js"
      }
    }
    </script>

    <style>
        html, body { height: 100%; margin: 0; }
    </style>
</head>
<body>
    <!-- one empty element; the viewer builds everything inside it -->
    <div id="out" style="height: 100vh"></div>

    <script type="module" src="./main.js"></script>
</body>
</html>
```

**main.js**

```js
import { buildPages, createViewer } from 'report-studio';

// the layout file the designer saved
const layout = await fetch('./reports/sales-summary.json').then(r => r.json());

// your data, keyed by dataset name. The designer shows you the shape it
// expects; sales-summary.data.json is an example of it.
const data = {
    report: { period: 'June 2026', currency: 'USD' },
    sales: [
        { date: '2026-06-01', customer: 'Acme',  region: 'North', amount: 250 },
        { date: '2026-06-02', customer: 'Globex', region: 'South', amount: 500 }
    ]
};

createViewer({
    mount: '#out',
    paginated: buildPages(layout, data),
    title: layout.name
});
```

That is the whole integration:

* `buildPages(layout, data)` turns the layout plus your data into a page list.
* `createViewer({ mount, paginated, title })` mounts the full report viewer
  into the element you give it and returns a handle for paging, zoom, search,
  print, export and `destroy()`.

To open the report in a window of its own instead of inside your page, use
`openViewerWindow({ paginated, title })` — same viewer, called from a click or
a keypress so the browser does not block the window.

### Several tables

A report can hold any number of tables. Each one reads the dataset named in
its *Dataset* property, or the report's dataset if it names none, so each gets
its own array in your data:

```js
buildPages(layout, {
    orders:  [ { item: 'Widget', qty: 2, amount: 50 } ],
    refunds: [ { item: 'Gadget', qty: 1, amount: 20 } ]
});
```

Tables in the same band are stacked, one under another. Each splits across
pages on its own, and a table below another moves down by however far the one
above really ran. Two tables side by side are refused, because they would print
one after the other rather than together.

Totals can name the dataset they add up:

| Placeholder | Means |
| --- | --- |
| `{sum(orders.amount)}` | `amount` summed over every row of `orders` |
| `{count(refunds)}` | the number of rows in `refunds` |
| `{sum(amount)}` | `amount` over the first table's rows, as before |

The named dataset does not need a table of its own. Any array in the data can
be totalled this way.

Any number of tables can be grouped, each by a field of its own — see
[Grouping](#grouping).

For PDF, the viewer's export writes the file itself, with no extra dependency
and no print dialog. It takes a second or two even for a report of a few
hundred pages, where the browser's print takes minutes. The text is real text
you can select and search, set in the PDF's built-in Helvetica, Times or
Courier, and lines, boxes and pictures are drawn as on the page. What those
fonts can't show, such as the ₹ sign or a Tamil or Malayalam word, is drawn by
the browser and placed in the line as a small picture, once per document. A
line in a web font becomes a picture as a whole. From code, call
`reportToVectorPDF(pages)`. For pages that aren't one built page each, such as
labels laid out on a sticker sheet, call
`drawingToVectorPDF({ width, height, pageCount, draw(ctx, n) })` and draw each
page with `drawPage`, moving and sizing it with `ctx.translate` and
`ctx.scale`.

#### Fonts in the PDF: ₹, Kannada, Tamil, Malayalam as real text

To get that text as real text instead of pictures, pass the font files with
`fonts`. The PDF embeds only the glyphs it uses, so a Kannada font of a few
hundred kilobytes adds a few kilobytes to an invoice. The text can be
selected, copied and searched.

```js
const kannada = await (await fetch('/fonts/NotoSansKannada-Regular.ttf')).arrayBuffer();
const kannadaBold = await (await fetch('/fonts/NotoSansKannada-Bold.ttf')).arrayBuffer();

const pdf = await reportToVectorPDF(pages, {
    fonts: [
        { family: 'Noto Sans Kannada', data: kannada },
        { family: 'Noto Sans Kannada', data: kannadaBold, weight: 'bold' }
    ],
    shaper   // see below; needed for Kannada, not for ₹
});
```

- A text item whose font family names one of these fonts is written in it.
  The family is matched without regard to case, and each character goes to
  the first font in the family list that has it, as in a browser. Give each
  weight and style you use its own file. A bold or italic face is not faked.
- Text that Helvetica, Times and Courier can't show, such as the ₹ in a
  Helvetica line, also falls back to any of these fonts that has it.
- Load the same files as web fonts (`@font-face`) too, so the page is
  measured and wrapped in the font the PDF uses.
- Only TrueType fonts (`.ttf`, or `.ttc` with `index`) are read. A `.otf` with
  CFF outlines, WOFF and WOFF2 are refused with an error that says so. Noto
  fonts are all available as `.ttf`.
- The viewer's export and print take the same options:
  `createViewer({ ..., pdf: { fonts, shaper } })`.

Latin, Greek, Cyrillic and symbols such as ₹ need nothing more. Kannada, Tamil,
Malayalam, Devanagari and the other Indic scripts, as well as Arabic and Thai,
need *shaping*: letters change order and join into conjuncts, and marks are
moved into place. That takes a real shaper, and Report Studio has no
dependencies, so you pass one in. Without one, these scripts stay pictures as
before (or `?` outside a browser).

A shaper is a function `shaper(text, font)` that returns the glyphs, left to
right, in font units:
`[{ glyph, cluster, xAdvance, xOffset, yOffset }]`. Here `cluster` is the
UTF-16 index of the first character the glyph stands for, and `font.data`
holds the font file's bytes. Return `null` to leave a text to the package.
This adapter uses [harfbuzzjs](https://github.com/harfbuzz/harfbuzzjs) 1.x
(`npm install harfbuzzjs`):

```js
import * as hb from 'harfbuzzjs';

const hbFonts = new WeakMap();

function shaper(text, font) {
    let hbFont = hbFonts.get(font);
    if (!hbFont) {
        hbFont = new hb.Font(new hb.Face(new hb.Blob(font.data), font.index));
        hbFonts.set(font, hbFont);
    }

    const buffer = new hb.Buffer();
    buffer.addText(text);              // UTF-16, so clusters are UTF-16 indexes
    buffer.guessSegmentProperties();   // script, language, direction
    hb.shape(hbFont, buffer);

    const positions = buffer.getGlyphPositions();
    return buffer.getGlyphInfos().map((info, i) => ({
        glyph: info.codepoint,          // a glyph id, after shaping
        cluster: info.cluster,
        xAdvance: positions[i].xAdvance,
        xOffset: positions[i].xOffset,
        yOffset: positions[i].yOffset
    }));
}
```

The same font object is passed in every time, so the adapter loads each font
into harfbuzz only once.

Copying shaped text gives back what was written in Chrome, Edge and Acrobat,
which read the PDF's `ActualText`. Firefox's viewer (pdf.js) doesn't read it,
so it copies the glyphs one by one, and a vowel sign that is drawn before its
consonant comes out in drawn order.

The toolbar's Print button (and ctrl+P) opens the browser's print dialog. In
Chrome, Edge and other Chromium browsers on a computer, it hands the dialog
that same PDF, so the dialog opens in about the time the PDF takes to write
and only asks which printer. Firefox, Safari and phone browsers print the
page itself, as before, which is slower for a long report. Printing from the
browser's own menu also prints the page.

For a report of more than one page, Print and Export's PDF first ask which
pages: All, the current page, or a range such as `1-3, 5, 8-` (`8-` is page 8
to the end). The range is checked as you type, and a page the report doesn't
have is named before you press Print. Enter confirms and Escape cancels. While
the PDF is written the dialog shows *Preparing page 12 of 340* with a Cancel
button that stops it. Each page keeps the number it was built with, so page 5
printed alone still says "Page 5 of 12".

From code, `viewer.print({ pages: '2-4' })` and
`viewer.downloadPDF({ pages: [0, 2] })` skip the question, and
`viewer.openPrintDialog('print' | 'pdf')` asks it.

For CSV, the viewer's export writes every table in the order they print. From
code, `toCSV(pages, { table: 'refunds' })` writes one table, and
`reportTables(pages)` lists the tables a report has.

For Excel, the export writes an `.xlsx` workbook with no extra dependency. It
has a *Report* sheet that reads like the report, plus one sheet per table with
a frozen, filterable header row. Numbers, booleans and dates in your data stay
numbers, booleans and dates.

The workbook keeps the report's look: fonts, sizes, colours, alignment, cell
padding, the table grid and header colours, row heights and column widths. On
the *Report* sheet each text item goes in the column under where it sits on the
page (the table columns are the grid), rows are spaced like the page, and
pictures, lines and boxes are drawn where the page has them, rounded corners
included. A box with text on it paints its fill into the cells underneath,
because Excel draws shapes above cells and a filled shape would hide the text.
A text item that prints only a placeholder's number, such as `{sum(amount)}`,
becomes a real number you can add up.

Pictures stored in the layout as `data:` URIs are embedded straight away.
Pictures loaded from URLs have to be fetched first, so the viewer's Excel
download starts a moment later for those reports. PNG, JPEG, GIF and BMP are
embedded; WebP and AVIF are left out.

From code, `toXLSX(pages)` returns the file's bytes (empty when there is
nothing to write); it embeds `data:` pictures only. `await toXLSXAsync(pages)`
fetches URL pictures first, and `reportImageSources(pages)` lists the URLs it
would fetch. Pass `{ report: false }` or `{ tables: false }` to leave a kind of
sheet out, or `{ styled: false }` for plain data with bold headers.

### Printing some pages

`reportToVectorPDF`, `reportToPDF`, `renderToCanvas` and `render` take a
`pages` option: a range string of page numbers as printed (1 is the first), or
an array of indexes into `built.pages` (0 is the first).
The async ones also take `onProgress` and `signal`:

```js
import { reportToVectorPDF, parsePageRange } from 'report-studio';

const controller = new AbortController();

const pdf = await reportToVectorPDF(built, {
    pages: '1-3, 5',                       // or [0, 1, 2, 4]
    onProgress: ({ done, total }) => console.log(`${done} of ${total}`),
    signal: controller.signal              // controller.abort() stops it between pages
});

parsePageRange('1-3, 5, 8-', 10);          // [1, 2, 3, 5, 8, 9, 10]
parsePageRange('12', 10);                  // RangeError: "12" is past the last page; pages run from 1 to 10.
```

* `onProgress({ done, total, phase })` is called after each page (`phase` is
  `'pages'`). `renderToCanvas` for one page also reports each picture it loads,
  with `phase: 'images'`.
* A cancelled run rejects with an `AbortError` `DOMException`.
* `renderToCanvas` with `pages` resolves to an array of canvases, one a page.
* `render()` is synchronous, so it takes `pages` but not `onProgress` or
  `signal`.
* An array counts from 0, as it did in 1.4, so `[0]` is the first page. A
  string counts the way a person reads the pages, so `'1'` is the first page.

### Grouping

Set *Group by* on a table and its rows are split into groups by that field.
Each grouped table has its own group header, drawn above each group, and group
footer, drawn under it, so two grouped tables can look different and total
different things. In the layout file a table carries them as `grouping`:

```json
{
  "type": "table", "id": "refunds", "dataset": "refunds",
  "grouping": [{
    "by": "reason",
    "header": { "height": 24, "items": [ { "id": "reason", "type": "text", "value": "Reason: {reason}" } ] },
    "footer": { "height": 20, "items": [ { "id": "subtotal", "type": "text", "value": "Subtotal {sum(amount)}" } ] }
  }]
}
```

Inside a group band, `{reason}` is the group's value and `{sum(amount)}` adds
up that group's rows only. A group that runs over a page break prints its
header again on the next page and its footer only once, where it ends. Either
band may be `null`, but not both.

#### Ordering groups, and a page per group

By default, groups come in the order their values first appear in the data.
Each level can change that, either in the layout file or with *Order groups*
and *New page for each group* in the designer:

- `"sort": "asc"` or `"desc"` orders that level's groups by value. Numbers
  sort as numbers, so 9 comes before 10, and "Item 9" comes before "Item 10".
  Inner levels are sorted within each outer group.
- `"newPage": true` starts every group of that level on a new page, except the
  table's first group. The page repeats the column labels and every level's
  header. A group longer than a page still continues onto the next.

#### Groups within groups

A table can be grouped more than once — by region, and within each region by
city. In the designer, select a grouped table and press *Group within each
group*. Then type the field into *Then group by*. Each level can be moved out
or removed from there. In the layout file, each level is one more entry in
`grouping`, with the outermost first:

```json
"grouping": [
  { "by": "region",
    "header": { "height": 24, "items": [ { "id": "r", "type": "text", "value": "Region {region}" } ] },
    "footer": { "height": 20, "items": [ { "id": "rt", "type": "text", "value": "Region total {sum(amount)}" } ] } },
  { "by": "city",
    "header": { "height": 20, "items": [ { "id": "c", "type": "text", "value": "{city}" } ] },
    "footer": { "height": 20, "items": [ { "id": "ct", "type": "text", "value": "City total {sum(amount)}" } ] } }
]
```

- Each inner group sits inside its outer one. "Oslo" under North and "Oslo"
  under South are two separate groups.
- Each level's aggregates cover its own group. The region footer adds up the
  whole region, and the city footer adds up that city only.
- Headers print outermost first where their groups start. Footers print
  innermost first where their groups end. The last city of a region prints its
  city footer and then the region footer.
- The column labels head each outermost group, not every city.
- A page that continues a group repeats every level's header, so it still shows
  "North › Oslo". The footers that finish a group are kept on the same page as
  its last row.
- No two levels may group by the same field, and a table may be grouped at
  most 8 levels deep (`MAX_GROUP_LEVELS`).
- In CSV and XLSX exports, each level gets its own column. The columns are
  named after the fields; pass `groupLabel: ['Region', 'City']` to name them
  yourself.

Layouts written before 2.0 group with a report-wide or per-table `groupBy` and
the report's own *groupHeader* and *groupFooter* bands. They still work
unchanged, and the designer moves them onto the table when it opens them.
`normalizeGrouping(layout)` does the same from code.

### Number and date formats

Select a text item, or look at a table column's card. Then press its **Format**
button to choose how its values print. You can also right-click a text item
and choose **Format…**, or right-click a table cell and choose **Format
"Amount" column…** to format the column under the pointer. The Format Editor
offers:

- **Number, Currency or Percent:** decimal places, digit groups (`1,234,567`,
  Indian `12,34,567`, or none), how negatives show (`-1,234`, `(1,234)` or
  `1,234-`), and how zero shows (`0.00`, `-` or blank). Currency also has a
  symbol, placed before or after the number. Percent multiplies by 100, so
  `0.125` prints as `12.50%`.
- **Date or Date & time:** a layout such as `dd/MM/yyyy`, `dd-MMM-yyyy` or
  `d MMMM yyyy`, or a pattern of your own built from `yyyy MM MMM dd HH hh mm
  ss a`.
- **Words:** the amount written out, as on a cheque or an invoice's "amount
  chargeable" line. Indian digit groups give lakh and crore (`One Lakh Twenty
  Thousand`); the others give million and billion. Optional: a unit
  (`Rupees`), placed before or after; hundredths (`Paise` - without them a
  fraction prints as `and 50/100`); an ending (`Only`); and the letters' case
  (`One Hundred`, `ONE HUNDRED`, `one hundred`, `One hundred`).
- **As it comes:** no formatting, which is the default.

A sample line shows real values as you choose. In the layout file, a format
sits on the item or the column:

```json
{ "field": "amount", "label": "Amount", "format": { "type": "currency", "decimals": 0 } }
```

```json
{ "type": "text", "value": "{grandTotal}",
  "format": { "type": "words", "grouping": "indian", "unit": "Rupees", "subunit": "Paise", "suffix": "Only" } }
```

prints `Rupees One Lakh Twenty Thousand Fifty and Fifty Paise Only` for
`120050.5`. In Excel it stays text.

**The report's defaults.** How digits are grouped, the currency symbol and the
date layout are set once for the whole report, under *Numbers and dates* on the
report rail (`layout.format`). An item's format only stores what differs from
them, so changing the report's defaults changes every format that didn't ask
for something else. A new report is neutral: `1,234,567`, no symbol, and
`2026-06-17`. **Use Indian** sets `₹`, `1,00,000` and `dd/MM/yyyy` in one
click.

```json
"format": { "grouping": "indian", "symbol": "₹", "pattern": "dd/MM/yyyy" }
```

What it applies to:

- **Table cells.** Each cell prints in its column's format, and row heights are
  measured on the printed text.
- **Text placeholders, totals and group totals.** In a text item such as
  `Total {sum(amount)}`, every placeholder prints in the item's format, and the
  words stay as typed. `{count()}` always prints as a plain count.
- **`{today}`** prints in the report's date layout, or the item's own if it has
  a date format.
- **Dates** come from the data as written (`2026-06-17`), so they never shift a
  day across time zones. Values that aren't the format's type (a name in a
  number column, an impossible date) print as they are.
- **Excel.** Numbers stay real numbers and dates become real Excel dates, each
  shown with a matching Excel number format, so the workbook still adds up and
  sorts. A text item that is a single placeholder, such as a grand total,
  becomes a formatted number on the Report sheet. Excel has no lakh grouping,
  so Indian grouping uses conditional formats (`[>=10000000]` and
  `[>=100000]`). As a result, a negative number of a lakh or more shows
  international grouping in Excel, and the "zero shows as" choice isn't carried
  over.
- **CSV** writes the values themselves (`100000`, `2026-06-17`) by default.
  Pass `{ formatted: true }` to write what's printed.

`formatValue(value, format, defaults)` and `excelNumberFormat(format, defaults)`
are exported for hosts that need the same rules.

### Calculated columns

A column can show a calculation instead of a field: type it into the
**Calculation** box on the column's card. The result is worked out for each row
and stored under the column's field, so from then on it behaves like any other
field. It's formatted and highlighted, totalled by `{sum(amount)}` in any band,
grouped and sorted by, and exported to Excel and CSV.

```json
{ "field": "amount", "label": "Amount", "expression": "{qty} * {price}", "format": { "type": "currency" } }
```

| Calculation | Gives |
|---|---|
| `{qty} * {price}` | arithmetic on fields: `+ - * / %` and brackets |
| `round({amount} * 0.18, 2)` | GST at 18%, to 2 places |
| `{amount} + {tax}` | a column can use an earlier column's result |
| `{amount} - avg({amount})` | how far each row is from the average |
| `percentage({amount})` | each row's share of the table total |
| `percentage({amount}, group)` | each row's share of its own group |
| `percentage({qty}, 500)` | each row as a share of a target |
| `max({qty}, 1)` / `abs({diff})` | the larger of two values / without the sign |

- **Totals over the table:** `sum()`, `avg()`, `min()`, `max()` and `count()`
  work over every row of the table, and can take a calculation themselves:
  `sum({qty} * {price})`.
- **Missing inputs:** if an input isn't a number (a blank, a name), or a value
  is divided by zero, the result is blank rather than an error.
- **Errors:** a calculation that can't be read is reported with what's wrong
  and where, for example `expression ends where a value is expected`.
- **Shares:** a column whose calculation is a `percentage()` prints as a
  percentage unless it has a format of its own.
- **Your data:** the rows you pass in are never changed; calculated values go
  onto copies.

### Percentages

`{percentage(...)}` gives a value as a share of another, such as each
product's share of total sales. It works in any band and prints as a
percentage.

| Placeholder | Means | Example |
|---|---|---|
| `{percentage(sum(total))}` | this group's sum ÷ the whole table's | `57.08%` |
| `{percentage(sum(total), parent)}` | this group's sum ÷ the group outside it (nested grouping) | city as a share of its region |
| `{percentage(sum(total), 50000)}` | ÷ a target | `112.40%` of target |
| `{percentage(sum(total), max(total))}` | ÷ another aggregate over the whole table | |
| `{percentage(1000)}` | a number ÷ the table's money column total | `0.09%` |
| `{percentage(count())}` | this group's rows ÷ all rows | |

- **The part** can be any aggregate (`sum`, `count`, `avg`, `min`, `max`) or a
  plain number. **What it's divided by** is optional: leave it out for the
  whole table's total, or give a number, another aggregate, or `parent`.
- **A plain number** with nothing to divide by is taken as a share of the
  table's money column: the first column formatted as currency, then as a
  number, then the right-most column that holds numbers.
- **In a report band** (not a group band), the part is the whole table, so
  `{percentage(sum(total))}` is 100%. Give a target or another aggregate
  instead.
- **How it prints:** with 2 decimals by default. Give the text item a Percent
  format to change the decimals or the negative style. It prints as a
  percentage even inside a currency-formatted item.
- **Dividing by zero:** a share of zero, or of a field with no numbers, prints
  blank.
- **Highlight rules** test the percentage as read (57.08), not the fraction.
- **Excel:** a text item that is only a percentage goes into Excel as the
  fraction (0.5708) with a `0.00%` format.
- **Designer:** "Percentage of total" is in the placeholder tool next to Sum
  and the other aggregates.

### Conditional formatting

Highlight values by what they are, like Crystal Reports' Highlighting Expert:
show negative amounts in red, shade overdue invoices, mark totals over a
target in green. Rules can go in three places:

- **A table column**, under *Highlight* on its card, or by right-clicking a
  cell and choosing *Highlight "Amount" column…*. A rule tests the cell's
  value or another field of its row, and styles that cell.
- **A table's rows**, under *Row highlight* on the table's rail, or *Highlight
  rows…* on the right-click menu. A rule tests a field of the row and styles
  every cell in it. A column's own rules are applied on top, so a red figure
  in a shaded row is both.
- **A text item**, under *Format → Highlight*. A rule tests the value it
  prints (when the item is a single placeholder such as `{sum(amount)}`), or
  any field of the data. In a group footer, it tests that group's own total.

Each rule is a condition and a style:

```json
"highlight": [
  { "when": { "op": "<", "value": 0 }, "style": { "color": "#b3261e", "fontWeight": "bold" } },
  { "when": { "op": ">=", "value": 100000 }, "style": { "color": "#1d6b3a", "background": "#e6f4ea" } }
],
"rowHighlight": [
  { "when": { "field": "status", "op": "=", "value": "Overdue" }, "style": { "background": "#fdecec" } }
]
```

- **Rule order.** Rules are checked in order, and only the first one that
  holds is used. The editor's ↑ button changes the order.
- **Tests:** equals, is not, less/more than, at most/at least, between (both
  ends included), contains, starts with, is empty, is not empty.
- **How values compare.** Numbers compare as numbers (`"1200"` counts), dates
  by their day, and text ignores case. A word is never ordered against a
  number or a date, so `"Pending" >= 1000` doesn't hold.
- **Styles:** text colour, fill, bold and italic. A rule changes only what it
  names.
- **Where it applies.** The page, its row heights (a bold cell is measured
  bold) and both Excel sheets all use the same rules. Excel cells are styled
  as printed; they aren't live Excel conditional formats.

### Formulas and conditions

Calculated columns, formulas in text and the conditions below all use one
small language. Nothing in it is ever run as JavaScript.

In the designer, the options in this section and the ones after it are on the
rail: *Printing* on every item (Show when, Print on, Keep with next, Keep on
one page), *Shows* and *Show when* on each column card, *Summary only* and
*Keep each group on one page* under Grouping, and *Prints* (report, labels or
letter), *Labels* and *Parameters* on the report rail. Values typed into a
parameter's *Preview with* box are used by the preview only.

| You write | Means |
| --- | --- |
| `qty`, `{qty}`, `customer.vip`, `lines[0].qty` | a field; braces are optional |
| `12`, `"Paid"`, `'Paid'`, `true`, `false`, `null` | a number, text, yes, no, nothing |
| `+ - * / %` | arithmetic |
| `= != < <= > >=` (also `==` and `<>`) | comparisons: numbers as numbers, text ignoring case |
| `and`, `or`, `not` (also `&&`, `\|\|`, `!`) | logic |
| `if(test, then, else)` | `then` when the test holds, else `else` |
| `isEmpty(x)` | whether `x` is nothing or blank text |
| `round(x, 2)`, `abs(x)`, `min(a, b)`, `max(a, b)` | as you'd expect |
| `sum(x)`, `avg(x)`, `min(x)`, `max(x)`, `count()` | over the rows in scope |

A test holds when its value is something: not nothing, blank, zero, `false`
or the text `"false"`.

**A formula in a text item** is a placeholder that starts with `=`:

```
Status: {= if(balance > 0, "Due", "Paid") }
{= if(sum(amount) > 100000, "Large order", "Order") }
```

In most bands, fields come from the report's data and `sum()` and the like
run over the first table's rows. In a group header or footer, fields come from
the group's row (then the data), and `sum()` runs over the group's rows. A
number prints in the item's format; a yes/no test prints `Yes` or `No`.

**A calculated column** can give text too:
`"expression": "if({qty} >= 10, \"Bulk\", \"Single\")"`.

**Turn an item.** Give a text, picture, box or line a `rotation` in degrees,
clockwise about its middle: `"rotation": 90` runs a text up the side of a
tag. Its `x`, `y`, `w` and `h` stay the box before it is turned. The PDF,
the canvas and the HTML turn it alike; Excel turns pictures, boxes and lines,
but its text sits in cells, which stay level. A table is never turned.

**In front or behind.** Give items a `layer`: a higher one covers a lower one.
By default a layer only counts inside its own band, and the bands are drawn
one after another - page header, report header, detail, report footer, page
footer - so nothing in the report header can cover the detail's table. Set
`"page": { ..., "stacking": "page" }` and layers count across the whole page
instead: a picture in the report header with a higher layer than the table is
drawn over it. Items on the same layer keep the band-by-band order. The PDF,
the canvas and the HTML stack alike.

**Show an item only when…** Give any item a `visibleWhen`:

```json
{ "type": "text", "id": "address", "value": "{customer.address}", "visibleWhen": "header.withAddress" }
{ "type": "table", "id": "lines", "visibleWhen": "count() > 0" }
```

- An item hidden in the detail band closes up its space: what's under it
  moves up. In a page or report header or footer, the space is left empty.
- In a group header or footer, the condition is asked for each group, so a
  "Top region" badge can show on some groups only.

**Show a column only when…** A column takes `visibleWhen` too, e.g.
`"visibleWhen": "sum(discount) > 0"` to show a Discount column only when
some row has one. The other columns share its width.

**Group rows in group bands.** In a group header or footer, `{region}` reads
the group's row, as it always has. `{row.region}` says the same thing
explicitly, and `{first(manager)}` and `{last(date)}` read the group's first
and last non-blank values.

### Parameters

Values chosen when the report is printed - a meeting date, a branch, a
"draft" flag. Declare them on the layout and read them as `{param.name}`, in
text, formulas and conditions:

```json
"params": [
  { "name": "meetingDate", "label": "Meeting date", "type": "date" },
  { "name": "draft", "default": false }
]
```

```js
buildPages(layout, data, { params: { meetingDate: '2026-12-01' } });
```

A parameter that isn't passed prints its `default`. `type` (`text`, `number`
or `date`) tells the designer what to ask for.

### Page totals and page-only items

For ledgers and statements that run over many pages:

| Placeholder | Prints |
| --- | --- |
| `{pageTotal(amount)}` | this page's rows added up |
| `{runningTotal(amount)}` | every page so far, this one included |
| `{carriedForward(amount)}` | the same, for the foot of a page; blank on the last page |
| `{broughtForward(amount)}` | every page before this one, for the top of the next; blank on page 1 |

They add up every table on the page that has the field; `sales.amount` adds
up only tables that read `sales`. They print in the item's format.

To keep a whole line ("Carried forward: …") to the right pages, give the item
`showOn`: `first`, `last`, `notFirst` or `notLast` (every page by default).

```json
{ "type": "text", "value": "Carried forward {carriedForward(amount)}", "showOn": "notLast" }
```

### Keeping things together

- **`keepTogether: true` on a table** moves it to a new page rather than split
  it, when it would fit on one page but not on what's left of this one.
- **`keepTogether: true` on a group level** does the same for each of its
  groups: header, rows, footer, and any groups inside.
- **`keepWithNext: true` on an item** (a heading, say) moves it to the next
  page with whatever is under it, rather than leave it alone at the bottom.

Something taller than a whole page still splits, since it can't be kept
together.

### Summary reports

`"summary": true` on a grouped table prints only its group footers: one line
per group, with no rows, column labels or group headers. To print a summary of
any layout without changing it, use `buildPages(layout, data, { summary: true })`.

### Labels

`"mode": "labels"` prints one record per label, several across and down each
sheet, for address labels, price tags and badges. Draw one label in the detail
band; it's repeated for every record of `dataset`:

```json
"mode": "labels",
"dataset": "customers",
"labels": { "width": 240, "height": 120, "gapX": 8, "gapY": 0 }
```

- `across` and `down` are worked out from the page, or set them yourself.
- `skip` leaves that many labels blank at the start of the first sheet, for a
  sheet that's already partly used.
- A label reads its record's fields as `{name}` and the report's data as
  usual (`{company.name}`).
- Page headers and footers print around each sheet, with `{page}`.
- Use a text item's `overflow: "shrink"` or `"ellipsis"` to keep long names
  inside the label.

### Letters (mail merge)

`"mode": "letter"` builds every band again for each record of `dataset`, so
each member, customer or tenant gets their own letter of one or more pages:

```json
"mode": "letter",
"dataset": "members"
```

- Text reads the record's fields (`Dear {name},`) mid-sentence, as anywhere.
- A table in the letter can read a list inside the record (`"dataset": "lines"`
  reads `record.lines`).
- `{page}` and `{totalPages}` count within each letter. Each page also carries
  `letter` (which letter it belongs to) and `letterPage`.

For long paragraphs, set a text item's alignment to **Justify** (`"align":
"justify"`): every line but a paragraph's last is spread to the full width, on
screen, on canvas and in the PDF.

### Images

An image item can get its picture in two ways:

* **Stored in the layout.** In the designer, click *Upload* in the image's
  properties. The picture is saved inside the layout JSON as a `data:` URI, so
  keep it small: files over 200 KB show a warning and files over 1 MB are
  refused. PNG, JPEG, GIF and WebP are accepted.
* **Read from your data.** Set *From data* to a path such as `company.logo`,
  and supply that path's URL in the data you pass to `buildPages`:

```js
buildPages(layout, {
    company: { logo: 'https://cdn.example.com/acme.png' },
    sales: [ /* ... */ ]
});
```

If an image has both, the data wins, so a stored picture works as a default
that your data can replace per customer. *Fit* controls how the picture sits in
its box: `contain` (fit inside), `cover` (fill and crop) or `fill` (stretch).
`"opacity"` fades the picture, from `0` (invisible) to `1` (solid, the default),
for a watermark behind the text; it applies on screen, in print, in the PDF
and in Excel.

For one picture across the whole sheet, use the page background instead of an
image item: `"page": { ..., "background": { "src": "...", "fit": "cover", "opacity": 0.3 } }`.
It covers the margins too, sits under everything else, and repeats on every
page. `fit` is `cover` (the default), `contain` or `fill`; `opacity` works as
above. It is drawn on screen, in print and in the PDF; the Excel export leaves
it out. Give it `x`, `y`, `w` and `h` (all four, measured from the sheet's
top-left corner, not the margin) to place it in a box of its own instead of
across the sheet; `fit` then applies inside that box, and any part past the
sheet's edge is not drawn.

Image URLs may be `http:`, `https:`, `blob:`, relative paths, or `data:` URIs
for PNG, JPEG, GIF, WebP, AVIF and BMP. Anything else, including `javascript:`
and SVG `data:` URIs, is not drawn. Remote images must be reachable from the
viewer's page. The viewer waits for images to finish loading before it prints.

**A picture per row.** A table column with `"type": "image"` draws its field
as a picture, fitted into the cell (`"fit"`: `contain`, `cover` or `fill`).
Row heights stay as declared, so set the table's `rowHeight` to the size you
want the pictures. The same URL rules apply.

```json
{ "field": "photo", "label": "Photo", "width": 80, "type": "image", "fit": "cover" }
```

**Pictures behind a login.** When your API only serves images with a token,
give the viewer a `loadImage` hook. It's called once per address, and can
return a Blob, a URL (such as a `blob:` URL), an `<img>`, or a canvas. The
answer is shown on screen and drawn into the PDF. `renderToCanvas`,
`reportToPDF` and `reportToVectorPDF` take a `loadImage` option too.

```js
createViewer({
    mount: '#report',
    paginated,
    loadImage: async (src) => (await fetch(src, { headers: { Authorization: `Bearer ${token}` } })).blob()
});
```

### With a bundler

Vite, webpack and the rest resolve bare names themselves, so there is no import
map and no path into `node_modules`. Import the stylesheet by name too:

```js
import { buildPages, createViewer } from 'report-studio';
import 'report-studio/viewer.css';
```

| Import | What it is |
| --- | --- |
| `report-studio` | the engine and the viewer |
| `report-studio/designer` | the designer, which most apps do not ship |
| `report-studio/viewer.css` | the viewer's styles, the report's included |
| `report-studio/designer.css` | the designer's styles, likewise |
| `report-studio/report.css` | the report alone, for drawing pages with no chrome |
| `report-studio/grid.css` | the on-screen grid's styles |

The stylesheets style only what the viewer and designer draw. Your page's
fonts, margins and CSS variables are left alone. The toolbar rearranges itself
when the viewer is narrow, whether it is on a phone or in a side panel.

## Large reports

**Building pages without freezing the page.** `buildPagesAsync` builds the
same pages as `buildPages`, but measures rows a few thousand at a time and
hands the thread back in between. A spinner keeps turning, `onProgress` says
how far it has got, and an `AbortSignal` can stop it:

```js
import { buildPagesAsync } from 'report-studio';

const paginated = await buildPagesAsync(layout, data, {
    signal: controller.signal,
    onProgress: ({ done, total, phase }) => bar.textContent = `${phase} ${done} of ${total} rows`
});
```

Measuring rows is nearly all of a long report's build time. A cell that fits
its column is now measured once rather than word by word: a 100,000-row table
builds in about a second, and the built pages take around 13 MB.

To print part of a long report with progress and a Cancel button, see
[Printing some pages](#printing-some-pages).

## Large tables: the grid

Paginating 100,000 rows takes a while, and nobody reads them a page at a time.
`createGrid` shows one table of a layout as a scrolling grid instead. It only
draws the rows that are on screen, so a million rows use a few dozen elements.

```js
import { createGrid } from 'report-studio';
import 'report-studio/grid.css';

const grid = createGrid('#orders', layout, { sales }, {
    height: 600,                       // or give the container a height
    onRowClick: (row, index) => openOrder(row.id)
});

grid.scrollToRow(25_000);
grid.setData({ sales: newer });        // regroups, keeps the scroll position
grid.rowCount;                         // data rows, group lines not counted
grid.destroy();
```

It reads the table the same way the printed report does:

* **Which table:** the first in the layout, or the one whose id you pass as
  `options.table`.
* **Data:** the same payload `buildPages` takes, or the table's rows as a
  plain array. Calculated columns are filled in.
* **Columns:** labels, the printed widths, alignment, each column's `format`
  over the report's format defaults, and the `highlight` / `rowHighlight` rules.
* **Grouping:** group header lines (indented per level) and footer lines, in
  the order the layout's `sort` asks for. A band's text is filled in for each
  group, totals included, and placed where the band puts it. A header band
  with no text shows the group's value instead. Pass `groupFooters: false` to
  leave footers out.

Things to know:

* Every line is the same height: the table's `rowHeight`, or
  `options.rowHeight`. Cells stay on one line and end in an ellipsis instead
  of wrapping. A group band is one line however tall it was designed, and only
  its text is drawn (lines, boxes and pictures are left out).
* Browsers can't scroll an element taller than about 16 million pixels
  (Firefox) or 33 million (Chrome, Safari). Past `MAX_SCROLL_HEIGHT` (10
  million pixels, which is about 357,000 rows of 28px) the grid scales the
  scroll position. Every row can still be reached, and the scroll bar covers
  the whole list, but one pixel of scrolling moves more than one pixel of rows.
* `refresh()` redraws the rows on screen after you change rows in place. To add
  or remove rows, call `setData`.
* For React there's `ReportGrid` in `report-studio/react`. It takes `layout`,
  `data`, `table`, `rowHeight`, `groupFooters` and `onRowClick` as props. Give
  it a height with `style`. New `data` goes to the same grid, and a `ref` gives
  you `scrollToRow`, `refresh` and `rowCount`.

## React

React components are included. React itself is not bundled: install it
yourself (version 18 or newer). Apps that don't use React never load it.

```jsx
import { ReportViewer } from 'report-studio/react';
import 'report-studio/viewer.css';

function SalesReport({ layout, sales }) {
    return (
        <ReportViewer
            layout={layout}
            data={{ report: { period: 'June 2026' }, sales }}
            title={layout.name}
            style={{ height: '100vh' }}
        />
    );
}
```

* Pass `layout` and `data`, or `paginated` if you've already called
  `buildPages`.
* Give the component a height. The viewer fills it and scrolls inside it.
* When `data` changes, the report is rebuilt and the reader stays on the same
  page and zoom level. Passing the same objects again rebuilds nothing, so keep
  `data` stable (state or `useMemo`) rather than building a new object on every
  render.
* A layout or data the engine can't use throws a `ReportError` while
  rendering. Wrap the component in an error boundary to show it.
* A `ref` gives you the viewer's controls: `next()`, `prev()`, `show(index)`,
  `find(text)`, `print()`, `downloadPDF()`, `downloadCSV()`, `downloadXLSX()`,
  `openPrintDialog()`, `setZoom(n)`, `fitWidth()`, and
  `page`, `pageCount` and `zoom`.

The designer is a separate import, like the plain-JS one:

```jsx
import { ReportDesigner } from 'report-studio/react/designer';
import 'report-studio/designer.css';

// a new report: no layout, the designer starts blank
<ReportDesigner store={store} style={{ height: '100vh' }} />

// reopening a saved report: pass it, with its id so Save writes back to it
<ReportDesigner id="sales-summary" layout={savedLayout} store={store}
    style={{ height: '100vh' }} />
```

`layout` and `id` are optional. Leave both out for a new report, and Save asks
for a name the first time.

`layout` is only where the designer *starts*, like an input's `defaultValue`.
From then on the designer owns it, so edits, selection and undo history
survive your component re-rendering. `onChange` is called after every edit,
undo and redo. It receives the designer's own object, so clone it before
storing it. To open a different report, change `id` (or the component's
`key`). `store` works as described under *Designing inside your own app*.
`createDesigner` also takes the same `onChange` option.

## Designing inside your own app

The command above is the usual way in, and it is a whole application. If you
would rather put the designer in a page of your own — an admin screen where
your users build their own reports — mount it the same way you mount the
viewer: one empty element, and it builds the rest inside it.

```js
import { createDesigner } from 'report-studio/designer';
import 'report-studio/designer.css';

const designer = createDesigner({
    mount: '#design',
    layout,                 // a saved layout, or omit for a blank report
    id: 'sales-summary',    // its filename stem, if it has one
    store                   // where Open and Save read and write; see below
});
```

`store` is how the designer reaches your reports. Leave it out and it talks to
the dev server the CLI runs, which is what the bundled designer page does.
Supply your own to save through your API instead:

```js
const api = '/api/reports';
const json = { 'content-type': 'application/json' };

const store = {
    // required: Open, and Save
    list: async () => fetch(api).then(r => r.json()),
    load: async (id) => fetch(`${api}/${id}`).then(r => r.json()),
    save: async (id, layout) => fetch(`${api}/${id}`,
        { method: 'PUT', headers: json, body: JSON.stringify(layout) }),

    // optional: the sample data the designer previews with. Without these two
    // the preview falls back to data derived from the layout, which is a
    // working designer - just one that never remembers your figures.
    loadData: async (id) => fetch(`${api}/${id}/data`)
        .then(r => (r.ok ? r.json() : null)),
    saveData: async (id, data) => fetch(`${api}/${id}/data`,
        { method: 'PUT', headers: json, body: JSON.stringify(data) }),

    // optional: Delete, in the report picker
    remove: async (id) => fetch(`${api}/${id}`, { method: 'DELETE' })
};
```

`list` returns `{ id, name }` objects — the picker shows the name and opens the
id. `loadData` must resolve to `null`, not throw, when a report has no data
file yet: that is an ordinary state, not a failure.

Give the mount element a height, as you do for the viewer. The designer fills
it, so your own header or tabs can sit above it. An element with no height
gets the full window.

`createDesigner` returns a handle with the current `layout`, `redraw()` and
`destroy()`. `openDesignerWindow(options)` opens the same designer in a window
of its own, for the same reason `openViewerWindow` does.

## TypeScript

Type declarations ship with the package, for every entry point. Nothing to
install. The layout file has types of its own, so a layout loaded from JSON can
be checked:

```ts
import { buildPages, createViewer, type Layout } from 'report-studio';

const layout: Layout = await fetch('./reports/sales-summary.json')
    .then(r => r.json());
```

`Layout`, `ReportItem`, `PaginatedReport`, `ViewerHandle`, `ReportStore`,
`DesignerHandle` and the component props are all exported as types.

## When a layout is wrong

`validateLayout(layout)` lists everything wrong with a layout at once, and
`buildPages` throws a `ReportError` for a layout it can't use. Each message
names what it's about and the value that was refused:

```
Detail band › table "lines" › column "Qty": format.type "money" is not one of: text, number, …
Detail band › box "frame": style.borderWidth must be a number of pixels greater than zero, such as 0.5 or 1 - it is 0
```

That's the form the designer shows, and a `ReportError` carries it as
`error.explained`. `validateLayout`, `error.issues` and the error's message
keep the plain path form (`bands[0].items[1].style.borderWidth …`) for code
that matches on it; `explainIssues(layout, issues)` turns one into the other.

## Licence

MIT