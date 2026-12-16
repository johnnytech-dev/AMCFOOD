'use strict';
/**
 * Write one row to admin_audit_log. The "actor" column (who made the
 * change) comes with the staff logins migration; until it has been run,
 * rows are written without it.
 */
let hasActor = true;

async function writeAudit(db, row) {
  const { actor, ...rest } = row;
  let res = await db.from('admin_audit_log').insert([hasActor ? { ...rest, actor: actor ?? null } : rest]);
  if (res.error && hasActor && /actor/.test(res.error.message)) {
    hasActor = false;
    res = await db.from('admin_audit_log').insert([rest]);
  }
  return res;
}

module.exports = { writeAudit };
