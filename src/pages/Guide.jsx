import { Link } from 'react-router-dom';
import { download, useApi } from '../api.js';
import { KINDS } from '../../shared/sheets.js';
import { date, number, when } from '../format.js';
import { BRAND } from '../brand.js';
import { Button, Icon, Page, Wait, useApp } from '../ui.jsx';

const SECTIONS = [['data', 'Your data'], ['how', 'How it works'], ['month', 'Every month'], ['add', 'Adding and changing'], ['excel', 'Excel formats'], ['decide', 'Needs decision'], ['reports', 'Reports and backup'], ['know', 'Good to know']];
const H = ({ id, children }) => <h2 id={id} className="guide-h">{children}</h2>;

export default function Guide() {
  const { me } = useApp();
  return <Page title="Guide" sub={`How ${me.business || BRAND.name}’s tracker works, how to put information in, and how to change it later.`}>
    <nav className="toc scroll" aria-label="Sections">{SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</nav>
    <div className="guide">
      <DataNow />
      <H id="how">How it works</H>
      <ol className="flow">
        <li><span><Icon name="assign" /></span><b>Assign</b><p>Give each doctor the medicines he prescribes, and the shops his patients buy from.</p></li>
        <li><span><Icon name="bill" /></span><b>Bill</b><p>Import the monthly sales sheet from the billing software, or type a bill in.</p></li>
        <li><span><Icon name="doctor" /></span><b>Trace</b><p>Every medicine on every bill is traced to the doctor who prescribed it, by itself.</p></li>
      </ol>
      <p><b>The rule:</b> a bill line goes to the doctor who has <b>that medicine</b> assigned <b>and</b> is linked to <b>that shop</b>, on the bill’s date.</p>
      <ul>
        <li>Exactly one doctor fits: it goes to him automatically.</li>
        <li>Two or more fit: the line waits on <Link to="/decide">Needs decision</Link>. Answer once with <b>Always</b> and it is remembered.</li>
        <li>Nobody fits: it shows under <Link to="/decide?tab=none">No doctor found</Link>, with the reason.</li>
        <li>The sheet names the doctor (a Doctor or Prescriber column): that doctor gets it. <code>OTC</code> means a counter sale.</li>
      </ul>

      <H id="month">Every month</H>
      <ol className="steps">
        <li><b>Export the sales register</b> from the billing software (the “company wise bill no wise sale” report), for the month.</li>
        <li>Open <Link to="/import?kind=bills">Import Excel → Bills</Link> and choose the file. Columns are recognised by themselves; check the preview and press <b>Check</b>, then <b>Import now</b>. Bills already imported are skipped, so importing the same file twice is safe.</li>
        <li>Open <Link to="/decide">Needs decision</Link>. Answer each question: pick the doctor and press <b>Always Dr … here</b> (remembered for next time) or <b>Only these lines</b> (just this once).</li>
        <li>Look at <Link to="/">Overview</Link> and <Link to="/reports">Reports</Link>. Download any report as Excel.</li>
        <li>Record money received from shops in <Link to="/payments">Payments</Link>, so each shop shows what it still owes.</li>
      </ol>

      <H id="add">Adding and changing information</H>
      <div className="scroll"><table className="guide-table">
        <thead><tr><th>What</th><th>By hand</th><th>By Excel</th></tr></thead>
        <tbody>
          <tr><td><b>A doctor</b></td><td><Link to="/doctors">Doctors</Link> → Add doctor</td><td>Import Excel → Doctors</td></tr>
          <tr><td><b>Their medicines and shops</b></td><td><Link to="/assign">Assign medicines</Link>: choose the doctor, press Add medicines or Add shops, Save</td><td>Import Excel → Assignments</td></tr>
          <tr><td><b>A shop</b></td><td><Link to="/shops">Shops</Link> → Add shop</td><td>Import Excel → Shops (new shops are also added by the Bills import)</td></tr>
          <tr><td><b>A medicine</b></td><td><Link to="/medicines">Medicines</Link> → Add medicine</td><td>Import Excel → Medicines (also added by the Bills import)</td></tr>
          <tr><td><b>A bill</b></td><td><Link to="/bills/new">Bills → New bill</Link></td><td>Import Excel → Bills</td></tr>
          <tr><td><b>A rep</b></td><td><Link to="/reps">Reps</Link> → Add rep, then choose him on each doctor</td><td>The Rep column of the Doctors sheet</td></tr>
          <tr><td><b>Money received or paid</b></td><td><Link to="/payments">Payments</Link></td><td>Not by Excel</td></tr>
        </tbody>
      </table></div>
      <h3>Change many things at once</h3>
      <ol className="steps">
        <li>On Doctors, Shops or Medicines press <b>Download Excel</b> (or use the buttons under “Your data” above).</li>
        <li>Change what you need in Excel and save. Keep the headings. Add new rows at the bottom.</li>
        <li><Link to="/import">Import Excel</Link>, choose the same kind, and import the file. Existing records are updated, new rows are added. A record with a <b>Code</b> is found by its code, so changing its name in Excel renames it.</li>
      </ol>
      <h3>Removing or stopping</h3>
      <ul>
        <li>Deleting a row in Excel does <b>not</b> delete anything. Remove things in the app.</li>
        <li><b>A medicine is theirs at some shops but not others:</b> Assign medicines → the doctor → press the medicine. Every shop starts ticked; untick the shops where it isn’t theirs, then Save. <b>By shop</b> shows the same thing the other way round.</li>
        <li><b>Two doctors have the same medicine at the same shop:</b> <Link to="/assign?tab=shared">Assign medicines → Shared medicines and ratios</Link>. Give it all to one doctor, or write a percentage for each, such as 40, 40 and 20. New bills follow it. The <b>Change</b> button on the doctor’s page does the same.</li>
        <li><b>Take a medicine or shop off a doctor:</b> Assign medicines → the doctor → press it → <b>Take this medicine off</b> → Save. Choose <b>Stop from today</b> (earlier bills stay with them) or <b>Remove completely</b> (for mistakes).</li>
        <li><b>Monthly target or start date:</b> Assign medicines → the doctor → press the medicine → <b>Monthly target and start date</b>.</li>
        <li><b>Give a doctor the same as another:</b> Assign medicines → the doctor → Add medicines → <b>Or copy from another doctor</b>.</li>
        <li><b>A doctor who stopped:</b> edit him and untick Active. His links stop from today; past sales stay.</li>
        <li>Anything with sales recorded can’t be deleted, only made inactive, so past reports stay correct.</li>
      </ul>

      <H id="excel">Excel formats</H>
      <p>Each format can be downloaded as a blank sheet with the right headings. Columns marked <b>needed</b> must be there; the rest are optional. Other headings in the list are recognised too, so exports from the billing software work as they are.</p>
      {['bills', 'assignments', 'doctors', 'shops', 'medicines'].map((kind) => <Format key={kind} kind={kind} />)}

      <H id="decide">Answering Needs decision</H>
      <ul>
        <li><b>Two or more doctors fit:</b> each has the medicine and the shop. Doctors who have sold that medicine at that shop before are shown first; the rest are under <b>Show more</b>. The reason is under each name.</li>
        <li><b>Wrong name?</b> Press the cross beside it. That doctor is no longer suggested, or matched, for that medicine at that shop. <b>Put back</b> undoes it. If only one doctor is left, the lines go to that doctor; the page asks first.</li>
        <li><b>Missing name?</b> Choose it under <b>Add another doctor</b>. It stays on the list for that medicine at that shop.</li>
        <li><b>Split by percentage:</b> press the names that share it and write each one’s part, such as 30, 25 and 45. They must make 100. Keep it for good with <b>Always split like this here</b>, or settle only the lines shown.</li>
        <li><b>No doctor found:</b> nobody has that medicine at that shop. The reason is shown, and the likely doctors are offered first.</li>
        <li><b>Always Dr … here:</b> this medicine at this shop goes to him from now on, and every earlier line like it is settled too. Any missing assignment or link is added.</li>
        <li><b>Only these lines:</b> settles just the lines shown, nothing is remembered.</li>
        <li><b>See the lines → Split or choose:</b> share one line between doctors by percentage or by units, or mark it as a counter sale.</li>
        <li>Any line can be changed later from its bill (Bills → the bill → Change).</li>
        <li><b><Link to="/decide?tab=check">Check all bill rows</Link>:</b> goes through every medicine on every bill, by doctor, medicine or shop. <b>Worth a look</b> means older sheets name a different doctor for that medicine at that shop. Press <b>Correct</b> to tick an answer, <b>Change doctor</b> to fix it, or <b>Change ratio</b> to share a split differently. If an answer changes later, its tick goes and it comes back to be checked.</li>
      </ul>

      <H id="reports">Reports and backup</H>
      <ul>
        <li><Link to="/reports">Reports</Link>: doctor-wise, doctor + medicine + shop, assigned against sold (with targets), medicine-wise, shop-wise, rep-wise, area-wise, city-wise, scheme-wise and every bill line. Each downloads as Excel.</li>
        <li>The period at the top of every page (this month, last month, this year April–March, or your own dates) applies everywhere.</li>
        <li><b>Filters:</b> on <Link to="/bills">Bills</Link> and Reports, narrow by shop, city or area. <b>More filters</b> adds medicine, scheme, and sales or returns. The Excel download has only what the filters show.</li>
        {me.user.role === 'owner' && !me.demo && <li><b>Backup:</b> <Link to="/settings">Settings</Link> → Download backup gives one Excel file with everything, in the import formats.</li>}
        <li><b>People:</b> the owner can add staff in Settings. Staff can import, add bills and assign; only an owner can delete, undo imports and manage people.</li>
      </ul>

      <H id="know">Good to know</H>
      <ul>
        <li><b>Amounts</b> are taken from the sheet as they are (the taxable value). Typed bills use rate, discount and GST.</li>
        <li><b>Returns</b> (bill type SR or CN, or a minus amount) count as negative quantity and amount. They are saved as SR- and the bill number.</li>
        <li><b>City and area</b> come from the bill. An address you typed in yourself is kept.</li>
        <li><b>Two shops with one name</b> are kept apart when their account numbers differ. The second has its number after its name.</li>
        <li><b>Total check:</b> before importing, the rows are compared with the total printed at the bottom of the sheet.</li>
        <li><b>Names:</b> “R.K. Medical” and “R K MEDICAL” are the same shop; “DEMOLIV 300MG TAB” and “DEMOLIV 300MG TAB 10T” are the same medicine (different strengths never match). A doctor written as “NAME      SELF” is read as NAME.</li>
        <li><b>Codes</b> from the billing software (shop ACNO, item ITEMC, prescriber P.CODE) are saved and matched first, so spelling changes don’t create duplicates.</li>
        <li><b>Undo:</b> a bills import can be undone from Import Excel → Earlier imports.</li>
        <li><b>The demo</b> (from the sign-in page) is a separate, made-up copy. Nothing done there touches this data.</li>
      </ul>
    </div>
  </Page>;
}

function DataNow() {
  const state = useApi('/data-summary');
  return <>
    <H id="data">Your data right now</H>
    <Wait state={state}>{(d) => <>
      <div className="scroll"><table className="guide-table">
        <thead><tr><th>List</th><th className="num">How many</th><th>Needs attention</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>
          <Row label="Doctors" to="/doctors" n={d.doctors} kind="doctors" note={[d.doctors_without_medicines && `${number(d.doctors_without_medicines)} without medicines`, d.doctors_without_shops && `${number(d.doctors_without_shops)} without shops`]} />
          <Row label="Shops" to="/shops" n={d.shops} kind="shops" note={[d.shops_without_doctors && `${number(d.shops_without_doctors)} not linked to any doctor`]} />
          <Row label="Medicines" to="/medicines" n={d.medicines} kind="medicines" />
          <Row label="Assignments" to="/assign" n={d.medicine_links + d.shop_links} kind="assignments" detail={`${number(d.medicine_links)} medicine and ${number(d.shop_links)} shop links, ${number(d.rules)} “always” rules`} />
          <Row label="Reps" to="/reps" n={d.reps} />
          <Row label="Bills" to="/bills" n={d.bills} kind="bills" detail={d.bills ? `${date(d.first_bill)} to ${date(d.last_bill)}` : null} note={[d.waiting && <Link key="w" to="/decide">{number(d.waiting)} lines need a decision</Link>, d.no_doctor && <Link key="n" to="/decide?tab=none">{number(d.no_doctor)} lines have no doctor</Link>]} />
          <Row label="Payments" to="/payments" n={d.payments} />
        </tbody>
      </table></div>
      <p className="sub">{d.last_import ? `Last import: ${when(d.last_import)}. ` : ''}To change many records at once: Download Excel, edit, then import it back as the same kind.</p>
    </>}</Wait>
  </>;
}
function Row({ label, to, n, kind, detail, note = [] }) {
  const notes = note.filter(Boolean);
  return <tr>
    <td><Link to={to}><b>{label}</b></Link>{detail && <small>{detail}</small>}</td>
    <td className="num">{number(n)}</td>
    <td>{notes.length ? notes.map((x, i) => <div key={i}>{x}</div>) : <span className="sub">–</span>}</td>
    <td className="num"><span className="guide-actions">{kind && <Button kind="small" icon="download" onClick={() => download(`/excel/data/${kind}`)}>Excel</Button>}{kind && <Link className="btn small" to={`/import?kind=${kind}`}>Import</Link>}</span></td>
  </tr>;
}
function Format({ kind }) {
  const { label, hint, fields } = KINDS[kind];
  return <div className="format">
    <div className="format-head"><h3>{label}</h3><Button kind="small" icon="download" onClick={() => download(`/excel/template/${kind}`)}>Blank format</Button></div>
    <p className="sub">{hint}</p>
    <div className="scroll"><table className="guide-table">
      <thead><tr><th>Column</th><th>Needed?</th><th>Also recognised</th></tr></thead>
      <tbody>{fields.map((f) => <tr key={f.key}><td>{f.label}</td><td>{f.required ? <b>needed</b> : 'optional'}</td><td className="sub">{f.aliases.slice(0, 6).join(', ')}</td></tr>)}</tbody>
    </table></div>
  </div>;
}
