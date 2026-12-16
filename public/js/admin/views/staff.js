/** Staff: who can sign in to the back office. Owners only (the server checks too). */
import { esc, dateTime, ago } from '../format.js';
import { dataTable, notice, formDialog, confirmDialog, icon, emptyState } from '../ui.js';

const ROLE = { owner: 'Owner', staff: 'Staff' };
const MIN = 10;

const passwordFields = (label = 'Password') => `
  <div class="field"><label class="field__label" for="s-pw">${esc(label)}</label>
    <input class="input" id="s-pw" name="password" type="password" autocomplete="new-password" minlength="${MIN}" required aria-describedby="s-pw-help">
    <p class="field__help" id="s-pw-help">At least ${MIN} characters. Give it to them in person or by phone, not by email.</p></div>
  <div class="field"><label class="field__label" for="s-pw2">${esc(label)} again</label>
    <input class="input" id="s-pw2" name="repeat" type="password" autocomplete="new-password" required></div>`;

const roleField = (role = 'staff') => `
  <div class="field"><label class="field__label" for="s-role">Role</label>
    <select class="select" id="s-role" name="role" aria-describedby="s-role-help">
      <option value="staff"${role === 'staff' ? ' selected' : ''}>Staff</option>
      <option value="owner"${role === 'owner' ? ' selected' : ''}>Owner</option>
    </select>
    <p class="field__help" id="s-role-help">Staff can use every dashboard. Owners can also add, change and switch off accounts.</p></div>`;

const checkPassword = (v) => (!v.password || v.password.length < MIN ? `The password needs at least ${MIN} characters.`
  : v.password !== v.repeat ? 'The two passwords are different.' : null);

export default {
  title: 'Staff',
  usesRange: false,
  skeleton: 'table',
  async load(ctx, signal) {
    if (!ctx.meta.staffLogins) return { missing: true };
    const res = await ctx.api('/staff', { signal });
    return { rows: res.data, me: res.meta.me };
  },
  render(d) {
    if (d.missing) {
      return `${notice('Staff logins need one more database update. In Supabase, open the SQL Editor and run supabase/migrations/20261217_staff_logins.sql, then refresh this page.', 'warn')}
        ${emptyState({ title: 'No staff accounts yet', text: 'Until then, sign in with the admin password.' })}`;
    }
    const active = d.rows.filter((r) => r.active);
    return `
      <div class="toolbar" style="justify-content:space-between;align-items:center">
        <p class="small muted">Everyone signs in with their own email and password, so the Activity log shows who changed what. The admin password still works for you as a master key.</p>
        <button type="button" class="btn btn--brand btn--sm" id="new-staff">${icon('plus', 'icon--sm')}Add a person</button>
      </div>
      ${active.length ? '' : notice('No one has an account yet. Add yourself first as an Owner, then your staff.', 'info')}
      ${dataTable({
        caption: 'Staff accounts',
        rows: d.rows,
        empty: 'No staff accounts yet',
        rowClass: (r) => (r.active ? '' : 'is-muted'),
        columns: [
          { label: 'Name', render: (r) => `<strong>${esc(r.name)}</strong>${d.me && d.me.id === r.id ? ' <span class="cell-sub">You</span>' : ''}<span class="cell-sub">${esc(r.email)}</span>` },
          { label: 'Role', render: (r) => `<span class="badge badge--${r.role === 'owner' ? 'live' : 'pay-other'}">${esc(ROLE[r.role] || r.role)}</span>` },
          { label: 'Status', render: (r) => (r.active ? 'Can sign in' : 'Switched off') },
          { label: 'Last signed in', render: (r) => (r.last_login_at ? `<span title="${esc(dateTime(r.last_login_at))}">${esc(ago(r.last_login_at))}</span>` : 'Never') },
          { label: 'Added', render: (r) => esc(dateTime(r.created_at)) },
          {
            label: '',
            render: (r) => {
              const self = d.me && d.me.id === r.id;
              return `<div class="actions">
                <button type="button" class="btn btn--ghost btn--xs" data-edit="${r.id}" data-fkey="edit-${r.id}">Edit</button>
                <button type="button" class="btn btn--ghost btn--xs" data-reset="${r.id}" data-fkey="reset-${r.id}">New password</button>
                ${self ? '' : `<button type="button" class="btn btn--ghost btn--xs" data-active="${r.id}" data-fkey="act-${r.id}">${r.active ? 'Switch off' : 'Switch on'}</button>`}
              </div>`;
            }
          }
        ]
      })}`;
  },
  mount(root, d, ctx) {
    if (d.missing) return;
    const find = (id) => d.rows.find((r) => String(r.id) === String(id));
    const save = async (method, path, body, okText) => {
      try {
        await ctx.api(path, { method, body });
        ctx.toast(okText);
        ctx.reload();
      } catch (err) {
        ctx.toast(err.message, 'error');
      }
    };

    root.querySelector('#new-staff').addEventListener('click', async () => {
      const v = await formDialog({
        title: 'Add a person',
        fieldsHtml: `
          <div class="field"><label class="field__label" for="s-name">Name</label>
            <input class="input" id="s-name" name="name" maxlength="80" required autocomplete="off"></div>
          <div class="field"><label class="field__label" for="s-email">Email</label>
            <input class="input" id="s-email" name="email" type="email" maxlength="200" required autocomplete="off" spellcheck="false"></div>
          ${roleField(d.rows.some((r) => r.active) ? 'staff' : 'owner')}
          ${passwordFields()}`,
        submitLabel: 'Add',
        validate: (x) => (!x.name ? 'Enter a name.' : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email) ? 'Enter a valid email address.' : checkPassword(x))
      });
      if (v) save('POST', '/staff', { name: v.name, email: v.email, role: v.role, password: v.password }, `${v.name} can now sign in.`);
    });

    root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', async () => {
      const r = find(b.dataset.edit);
      const self = d.me && d.me.id === r.id;
      const v = await formDialog({
        title: `Edit ${r.name}`,
        body: `<p>${esc(r.email)}</p>`,
        fieldsHtml: `
          <div class="field"><label class="field__label" for="s-name">Name</label>
            <input class="input" id="s-name" name="name" maxlength="80" required value="${esc(r.name)}"></div>
          ${self ? '' : roleField(r.role)}`,
        submitLabel: 'Save changes',
        validate: (x) => (!x.name ? 'Enter a name.' : null)
      });
      if (!v) return;
      const body = { name: v.name };
      if (!self) body.role = v.role;
      save('PATCH', `/staff/${r.id}`, body, `${v.name} saved.`);
    }));

    root.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', async () => {
      const r = find(b.dataset.reset);
      const v = await formDialog({
        title: `New password for ${r.name}`,
        body: '<p>They will be signed out everywhere and must use the new password.</p>',
        fieldsHtml: passwordFields('New password'),
        submitLabel: 'Set password',
        validate: checkPassword
      });
      if (v) save('PATCH', `/staff/${r.id}`, { password: v.password }, `New password set for ${r.name}.`);
    }));

    root.querySelectorAll('[data-active]').forEach((b) => b.addEventListener('click', async () => {
      const r = find(b.dataset.active);
      if (r.active) {
        const yes = await confirmDialog({
          title: `Switch off ${r.name}?`,
          body: `<p>${esc(r.name)} is signed out at once and can't sign in until you switch the account back on. Their past changes stay in the Activity log.</p>`,
          confirmLabel: 'Switch off',
          danger: true
        });
        if (!yes) return;
      }
      save('PATCH', `/staff/${r.id}`, { active: !r.active }, r.active ? `${r.name} is switched off.` : `${r.name} can sign in again.`);
    }));
  }
};
