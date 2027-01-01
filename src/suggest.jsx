import { evenPercents, suggest } from '../shared/match.js';
import { round2 } from '../shared/text.js';
import { date, number, rupees } from './format.js';
import { Icon } from './ui.jsx';

export { evenPercents, suggest };

/** Why a doctor is suggested, in a few words: the strongest thing known about them for this medicine at this shop. */
export function because(c) {
  if (c.here > 0) return `Sold it here before: ${number(c.here)} units`;
  if (c.added) return 'Added by you';
  const has = c.medicine && c.shop ? 'Has it, and this shop' : c.medicine ? 'Has this medicine, not this shop' : 'Has this shop, not this medicine';
  const more = c.ended ? `link stopped ${date(c.ended)}` : c.atShop > 0 ? `${number(c.atShop)} units of others here` : c.elsewhere > 0 ? 'sells it elsewhere' : 'no sale of either yet';
  return `${has} · ${more}`;
}

/** Suggested names to press, each with its reason. onRemove, if given, adds a cross that takes a wrong name off. */
export const Suggestions = ({ list, chosen, onPick, onRemove, busy }) => list.map((c) => <span key={c.id} className="suggest" data-on={chosen.includes(c.id)}>
  <button type="button" aria-pressed={chosen.includes(c.id)} onClick={() => onPick(c.id)}><b>{c.name}</b><small>{because(c)}</small></button>
  {onRemove && <button type="button" className="x" disabled={busy} aria-label={`Remove ${c.name} from the suggestions`} title="Wrong suggestion? Remove it" onClick={() => onRemove(c)}><Icon name="close" size={15} /></button>}
</span>);

/** Gives the unfilled boxes what is missing from `whole`, evenly. With nothing unfilled, the last box takes it. */
export function fillRest(shares, key, whole) {
  const empty = shares.filter((s) => !(Number(s[key]) > 0)), given = shares.reduce((t, s) => t + (Number(s[key]) || 0), 0);
  const to = empty.length ? empty : shares.slice(-1);
  const rest = round2(whole - given + (empty.length ? 0 : Number(shares.at(-1)?.[key]) || 0));
  if (rest <= 0) return shares;
  const each = Math.floor((rest * 100) / to.length) / 100;
  return shares.map((s) => { const i = to.indexOf(s); return i < 0 ? s : { ...s, [key]: i ? each : round2(rest - each * (to.length - 1)) }; });
}
export const given = (shares, key) => round2(shares.reduce((t, s) => t + (Number(s[key]) || 0), 0));
/** What a percentage comes to, shown next to its box. */
export const worth = (pct, { qty, amount }) => (Number(pct) > 0 ? `${number(round2((qty * pct) / 100))} units · ${rupees((amount * pct) / 100)}` : '–');
export const Given = ({ shares, by, whole }) => { const sum = given(shares, by); return <span className={sum === round2(whole) ? 'sub' : 'short'}>{number(sum)}{by === 'pct' ? '%' : ''} of {number(whole)}{by === 'pct' ? '%' : ''} given</span>; };
