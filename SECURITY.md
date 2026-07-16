# ShiftStuff security model

## Supported deployment boundaries

ShiftStuff has two deliberate identity modes:

1. **Loopback local mode** is the default. The service binds to `127.0.0.1`, uses the durable local administrator identity for audit events, and relies on operating-system access to the machine. Do not expose this mode to a LAN or the internet.
2. **Trusted reverse-proxy mode** is enabled only with `SHIFTSTUFF_TRUST_PROXY_AUTH=true`. The application then requires a proxy-supplied actor and recognized role on every API request. Employee identities also require an active ShiftStuff employee ID.

The proxy is part of the trusted computing base. It must authenticate the user, remove inbound `X-ShiftStuff-Actor`, `X-ShiftStuff-Role`, `X-ShiftStuff-Employee-Id`, and `X-ShiftStuff-User-Id` values, then set authoritative replacements. It must also set the public `X-Forwarded-Proto` and `X-Forwarded-Host`. Never enable trusted-proxy mode behind a proxy that forwards client-selected identity headers.

## Authorization boundaries

- Employees see their employee record, their time entries, leave, availability, and swap records, plus open or assigned shifts. They may create and update eligible owned records, run employee workflow actions on owned records, and export only their filtered personal timesheet.
- Managers can manage workforce and scheduling records, decide workflows, and export authorized collections.
- Administrators have manager permissions plus workspace settings and full destructive restore.
- Identity data in a backup never changes the actor controlling the current request.

Every authorization decision is enforced in `server/routes.js`; browser visibility is only a usability layer. Activity entries use the authenticated request actor while the persistent local session remains unchanged.

## Request-integrity boundary

State-changing requests require `application/json`. Cross-site Fetch Metadata is rejected, and any supplied `Origin` must equal the effective public origin. No permissive CORS response headers are emitted. This blocks form-based cross-origin changes and makes browser mutations same-origin by construction.

The default body limit is 100 MB. Operators may set `SHIFTSTUFF_MAX_IMPORT_MB` from 1 through 512. This is an availability guard, not a storage quota; size the process and reverse proxy consistently, and verify restores with production-scale backups.

## Data-integrity boundary

- Imported backups must match the ShiftStuff product and schema version. Populated backups require non-empty, structurally valid activity history.
- Entity/activity IDs use a restricted 1-128 character grammar.
- Workspace, entity, archive, activity, and payroll-freeze timestamps require strict parseable ISO values; active and archived records, relations, workflow values, and frozen payroll snapshots are validated before replacement.
- Restore merges imported events with durable local activity by event ID and appends an actor-attributed import event. It never deletes local audit evidence, including evidence for a record absent from the restored backup.
- Existing Approved and Locked entries with matching IDs cannot have source time or approval-time payroll evidence rewritten. Previously unseen finalized entries require a calculation consistent with their source time and frozen policy plus approval/lock activity evidence.
- Administrator-supplied backup files are not cryptographically signed. Structural and calculation validation does not authenticate the author or prove the provenance of historical values that have never existed locally; backups remain trusted sensitive inputs.
- CSV output neutralizes spreadsheet-formula prefixes.
- Persistence uses a temporary file followed by atomic rename and serializes writes inside one process.

## Deployment checklist

- Keep the Node process and data file owned by a dedicated service account.
- Terminate TLS at a maintained reverse proxy.
- Strip and replace every trusted identity/forwarding header.
- Restrict direct access to the Node port so clients cannot bypass the proxy.
- Keep the default loopback bind unless proxying from the same host; otherwise firewall the private bind.
- Align proxy and application request-size limits.
- Store backups outside the served directory, encrypt them at rest, and test full restoration regularly.
- Run only one ShiftStuff process per JSON data file. Use a transactional database adapter before adding multiple writers.
- Review activity history for unexpected exports, imports, settings changes, and manager workflow decisions.

## Reporting a vulnerability

Do not include employee data, credentials, private backups, or tokens in a report. Provide the affected route, expected versus actual authorization result, a minimal synthetic reproduction, and the ShiftStuff schema version.
