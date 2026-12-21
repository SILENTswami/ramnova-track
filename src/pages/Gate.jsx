import { useEffect, useState } from 'react';
import { post } from '../api.js';
import { BRAND } from '../brand.js';
import { Button, Field, Icon, Input, useAction } from '../ui.jsx';

const STEPS = [
  ['assign', 'Assign', 'Give each doctor the medicines they will write, and the shops their patients buy from.'],
  ['bill', 'Bill', 'Enter or import each shop’s bill, as it already comes out of your billing software.'],
  ['doctor', 'Trace', 'Every medicine on the bill is traced to the doctor who prescribed it, by itself.'],
];

export default function Gate({ firstRun, needsCode, demoAvailable, onIn }) {
  const [form, set] = useState({ business: BRAND.name });
  useEffect(() => { document.title = BRAND.name; }, []);
  const [opening, runDemo] = useAction();
  const openDemo = () => runDemo(async () => { await post('/demo/start', {}, { quiet: true }); onIn(); });
  const [busy, run] = useAction();
  const submit = (e) => { e.preventDefault(); run(async () => { await post(firstRun ? '/setup' : '/login', form, { quiet: true }); onIn(); }); };
  return <div className="gate">
    <div className="left">
      <img className="hero-logo" src={BRAND.logo} alt={BRAND.name} width="272" height="231" />
      <h1>See which doctor’s medicines your shops are buying.</h1>
      <ol className="route">{STEPS.map(([icon, title, text]) => <li key={title}><span><Icon name={icon} /></span><div><b>{title}</b><p>{text}</p></div></li>)}</ol>
    </div>
    <div className="right">
      <form onSubmit={submit}>
        <h2>{firstRun ? `Set up ${BRAND.name}` : `Sign in to ${BRAND.name}`}</h2>
        {firstRun && <p className="sub">You’re the first person here, so this account will be the owner. You can add your staff later.</p>}
        {needsCode && <Field label="Setup code" hint="The one-time code you were given with this link."><Input form={form} set={set} name="code" required autoComplete="off" /></Field>}
        {firstRun && <Field label="Business name"><Input form={form} set={set} name="business" placeholder={BRAND.name} /></Field>}
        {firstRun && <Field label="Your name"><Input form={form} set={set} name="name" required /></Field>}
        <Field label="Email"><Input form={form} set={set} name="email" type="email" required autoComplete="username" /></Field>
        <Field label="Password" hint={firstRun ? 'At least 8 characters.' : null}><Input form={form} set={set} name="password" type="password" required minLength={firstRun ? 8 : undefined} autoComplete={firstRun ? 'new-password' : 'current-password'} /></Field>
        <Button kind="primary" type="submit" busy={busy}>{firstRun ? 'Create account' : 'Sign in'}</Button>
        {!firstRun && <small>Forgot your password? Ask the owner to make you a new account.</small>}
      </form>
      {demoAvailable && <div className="demo-offer">
        <span><b>Just looking?</b> Open a demo with made-up doctors, shops and bills. It is completely separate: nothing in it touches the real account.</span>
        <Button busy={opening} onClick={openDemo}>Try the demo</Button>
      </div>}
    </div>
  </div>;
}
