import { useState } from 'react';
import { del, download, patch, post, useApi } from '../api.js';
import { when } from '../format.js';
import { Button, Field, Input, Modal, Page, Section, Table, ask, toast, useAction, useApp } from '../ui.jsx';

export default function Settings() {
  const { me, reload } = useApp();
  const owner = me.user.role === 'owner';
  const [biz, setBiz] = useState({ business: me.business ?? '' });
  const [pw, setPw] = useState({});
  const [busy, run] = useAction();
  return <Page title="Settings">
    {owner && <Section title="Business"><form className="form" style={{ maxWidth: 560 }} onSubmit={(e) => { e.preventDefault(); run(async () => { await patch('/settings', biz); reload(); }, 'Saved.'); }}>
      <Field label="Business name"><Input form={biz} set={setBiz} name="business" required /></Field><div style={{ alignSelf: 'end' }}><Button type="submit" busy={busy}>Save</Button></div>
    </form></Section>}
    {!me.demo && <Section title="Your password" note={`Signed in as ${me.user.email}.`}><form className="form" style={{ maxWidth: 560 }} onSubmit={(e) => { e.preventDefault(); run(async () => { await post('/password', pw, { quiet: true }); setPw({}); }, 'Password changed. Other devices have been signed out.'); }}>
      <Field label="Current password"><Input form={pw} set={setPw} name="current" type="password" required autoComplete="current-password" /></Field>
      <Field label="New password" hint="At least 8 characters."><Input form={pw} set={setPw} name="next" type="password" required minLength={8} autoComplete="new-password" /></Field>
      <div><Button type="submit" busy={busy}>Change password</Button></div>
    </form></Section>}
    {owner && !me.demo && <People me={me} />}
    {owner && <Section title="Backup" note="One Excel file with every doctor, shop, medicine, assignment, bill line and payment. Each sheet is in the import format, so it can be brought back in.">
      <Button icon="download" onClick={() => download('/excel/backup')}>Download backup</Button>
    </Section>}
  </Page>;
}

function People({ me }) {
  const state = useApi('/users');
  const [adding, setAdding] = useState(false);
  const remove = async (u) => { if (await ask({ title: `Remove ${u.name}?`, body: 'They won’t be able to sign in any more. What they entered stays.', action: 'Remove', danger: true })) { try { await del(`/users/${u.id}`); toast('Removed.'); } catch (e) { toast(e.message, 'bad'); } } };
  return <Section title="People who can sign in" note="Staff can add bills, import sheets and assign medicines. Only an owner can delete records, undo imports and manage people." actions={<Button onClick={() => setAdding(true)}>Add a person</Button>}>
    {state.data && <Table rows={state.data} columns={[{ key: 'name', label: 'Name', render: (u) => <>{u.name}<small>{u.email}</small></> }, { key: 'role', label: 'Role', render: (u) => (u.role === 'owner' ? 'Owner' : 'Staff') }, { key: 'created_at', label: 'Added', hide: true, render: (u) => when(u.created_at) }, { key: 'x', label: '', nosort: true, render: (u) => (u.id === me.user.id ? <small>You</small> : <Button kind="small" onClick={() => remove(u)}>Remove</Button>) }]} />}
    {adding && <AddPerson onClose={() => setAdding(false)} />}
  </Section>;
}
function AddPerson({ onClose }) {
  const [form, set] = useState({ role: 'staff' });
  const [busy, run] = useAction();
  return <Modal title="Add a person" small onClose={onClose} onSubmit={() => run(async () => { await post('/users', form); onClose(); }, 'Added. Give them their email and password to sign in.')} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Add</Button></>}>
    <div className="form" style={{ gridTemplateColumns: '1fr' }}>
      <Field label="Name"><Input form={form} set={set} name="name" required autoFocus /></Field>
      <Field label="Email"><Input form={form} set={set} name="email" type="email" required /></Field>
      <Field label="Password for them" hint="At least 8 characters. They can change it in Settings."><Input form={form} set={set} name="password" type="text" required minLength={8} autoComplete="new-password" /></Field>
      <Field label="Role"><select value={form.role} onChange={(e) => set({ ...form, role: e.target.value })}><option value="staff">Staff</option><option value="owner">Owner</option></select></Field>
    </div>
  </Modal>;
}
