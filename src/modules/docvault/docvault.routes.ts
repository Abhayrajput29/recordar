import { FastifyInstance } from 'fastify';
import { isValidUuid, sanitizeFilename } from '../../utils/sanitization';
import { DocVaultService } from './docvault.service';
import { verifyVaultToken } from './docvault.token';
import { docTypeEmoji, getExpiryStatus } from './docvault.types';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return 'Metadata only';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function registerDocVaultRoutes(
  app: FastifyInstance,
  docVault: DocVaultService
): Promise<void> {
  // 1. Minimal, mobile-friendly signed-link Web Vault
  app.get('/vault', async (request, reply) => {
    const query = request.query as { token?: string; q?: string };
    const payload = verifyVaultToken(query.token);

    if (!payload || payload.scope !== 'vault') {
      return reply
        .code(401)
        .type('text/html; charset=utf-8')
        .send(
          `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Recordar DocVault</title><style>body{font-family:-apple-system,sans-serif;background:#090b14;color:#e5e7eb;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;text-align:center}div{max-width:420px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);border-radius:18px;padding:28px}</style></head><body><div><h2>Link expired or invalid</h2><p>Send <strong>"open vault"</strong> to Recordar on WhatsApp to get a fresh private 1-hour link.</p></div></body></html>`
        );
    }

    const searchQ = (query.q ?? '').trim();
    const docs = searchQ
      ? await docVault.searchDocuments(payload.uid, searchQ)
      : await docVault.listDocuments(payload.uid);

    const tokenEnc = encodeURIComponent(query.token!);

    const cards =
      docs.length === 0
        ? `<div class="empty"><p>No documents found${searchQ ? ` for "${escapeHtml(searchQ)}"` : ''}.</p><p class="muted">Send any photo or PDF (insurance, RC, passport, warranty, prescription) to Recordar on WhatsApp with caption <strong>"save"</strong>.</p></div>`
        : docs
            .map((d) => {
              const st = getExpiryStatus(d.expiry_date);
              const fileLink =
                d.size_bytes > 0 ? docVault.buildFileUrl(payload.uid, d.id, 900) : null;
              const facts = Object.entries(d.key_facts ?? {})
                .slice(0, 4)
                .map(
                  ([k, v]) =>
                    `<span class="fact"><strong>${escapeHtml(k)}:</strong> ${escapeHtml(String(v))}</span>`
                )
                .join('');
              return `<article class="card" data-id="${escapeHtml(d.id)}">
                <div class="card-top">
                  <div class="title-row">
                    <span class="emoji">${docTypeEmoji(d.doc_type)}</span>
                    <div>
                      <h3>${escapeHtml(d.title)}</h3>
                      <div class="sub">${escapeHtml(d.doc_type)}${d.issuer ? ` • ${escapeHtml(d.issuer)}` : ''}${d.document_number_masked ? ` • ${escapeHtml(d.document_number_masked)}` : ''}</div>
                    </div>
                  </div>
                  <span class="badge badge-${st.state}">${escapeHtml(st.label)}</span>
                </div>
                ${d.summary ? `<p class="summary">${escapeHtml(d.summary)}</p>` : ''}
                ${facts ? `<div class="facts">${facts}</div>` : ''}
                <div class="card-foot">
                  <span class="meta">${d.expiry_date ? `Expiry: ${escapeHtml(d.expiry_date)} • ` : ''}${formatBytes(d.size_bytes)}</span>
                  <div class="actions">
                    ${fileLink ? `<a class="btn btn-primary" href="${escapeHtml(fileLink)}" target="_blank" rel="noopener">View / Download</a>` : ''}
                    <button class="btn btn-danger" onclick="delDoc('${escapeHtml(d.id)}')">Delete</button>
                  </div>
                </div>
              </article>`;
            })
            .join('');

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Recordar DocVault</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; padding: 24px 16px 60px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: radial-gradient(circle at top right, #1e2a66 0%, #090b14 55%);
      color: #f3f4f6; min-height: 100vh;
    }
    .wrap { max-width: 780px; margin: 0 auto; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 1.55rem; letter-spacing: -0.02em; }
    .subhead { color: #9ca3af; font-size: 0.88rem; margin-top: 2px; }
    form.search { display: flex; gap: 8px; margin-bottom: 18px; }
    input[type=search] {
      flex: 1; padding: 11px 14px; border-radius: 12px;
      border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.06);
      color: #fff; font-size: 0.95rem; outline: none;
    }
    input[type=search]:focus { border-color: #60a5fa; }
    .card {
      background: rgba(255,255,255,.045); border: 1px solid rgba(255,255,255,.1);
      border-radius: 16px; padding: 16px; margin-bottom: 12px; backdrop-filter: blur(8px);
    }
    .card-top { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; flex-wrap: wrap; }
    .title-row { display: flex; gap: 10px; align-items: center; }
    .emoji { font-size: 1.5rem; }
    h3 { margin: 0; font-size: 1.05rem; }
    .sub { color: #9ca3af; font-size: 0.82rem; margin-top: 2px; text-transform: capitalize; }
    .summary { color: #d1d5db; font-size: 0.9rem; margin: 10px 0 8px; line-height: 1.45; }
    .facts { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
    .fact { font-size: 0.78rem; padding: 4px 8px; border-radius: 8px; background: rgba(255,255,255,.07); color: #e5e7eb; }
    .card-foot { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; border-top: 1px solid rgba(255,255,255,.07); padding-top: 10px; margin-top: 8px; }
    .meta { color: #9ca3af; font-size: 0.8rem; }
    .actions { display: flex; gap: 8px; }
    .btn { padding: 7px 12px; border-radius: 10px; font-size: 0.82rem; font-weight: 600; border: none; cursor: pointer; text-decoration: none; }
    .btn-primary { background: #3b82f6; color: #fff; }
    .btn-danger { background: rgba(239,68,68,.15); color: #fca5a5; border: 1px solid rgba(239,68,68,.25); }
    .badge { font-size: 0.74rem; padding: 4px 9px; border-radius: 999px; font-weight: 600; white-space: nowrap; }
    .badge-expired { background: rgba(239,68,68,.2); color: #fca5a5; }
    .badge-urgent { background: rgba(245,158,11,.22); color: #fcd34d; }
    .badge-soon { background: rgba(59,130,246,.22); color: #93c5fd; }
    .badge-valid { background: rgba(16,185,129,.2); color: #6ee7b7; }
    .badge-none { background: rgba(255,255,255,.08); color: #9ca3af; }
    .empty { text-align: center; padding: 40px 20px; background: rgba(255,255,255,.03); border: 1px dashed rgba(255,255,255,.15); border-radius: 16px; }
    .muted { color: #9ca3af; font-size: 0.9rem; }
    .count { font-size: 0.82rem; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,.08); color: #e5e7eb; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>Recordar DocVault</h1>
        <div class="subhead">Private encrypted document &amp; expiry vault (link expires in 1 hour)</div>
      </div>
      <span class="count">${docs.length} doc${docs.length === 1 ? '' : 's'}</span>
    </header>
    <form class="search" method="GET" action="/vault">
      <input type="hidden" name="token" value="${escapeHtml(query.token!)}" />
      <input type="search" name="q" value="${escapeHtml(searchQ)}" placeholder="Search insurance, RC, passport, warranty..." />
      <button class="btn btn-primary" type="submit">Search</button>
    </form>
    ${cards}
  </div>
  <script>
    async function delDoc(id) {
      if (!confirm('Delete this document and its expiry reminders permanently?')) return;
      const res = await fetch('/api/vault/documents/' + encodeURIComponent(id) + '?token=${tokenEnc}', { method: 'DELETE' });
      if (res.ok) location.reload();
      else alert('Could not delete document (link may have expired).');
    }
  </script>
</body>
</html>`;

    return reply
      .code(200)
      .header('Cache-Control', 'no-store')
      .type('text/html; charset=utf-8')
      .send(html);
  });

  // 2. Secure single-file download / preview endpoint
  app.get('/vault/files/:id', async (request, reply) => {
    const params = request.params as { id: string };
    const query = request.query as { token?: string };
    if (!isValidUuid(params.id)) {
      return reply.code(400).send({ error: 'Invalid document ID' });
    }

    const payload = verifyVaultToken(query.token);
    if (!payload) {
      return reply.code(401).send({ error: 'Invalid or expired download link' });
    }
    if (payload.scope === 'file' && payload.docId !== params.id) {
      return reply.code(403).send({ error: 'Token not valid for this document' });
    }

    const file = await docVault.getFileForUser(params.id, payload.uid);
    if (!file || !file.file_data) {
      return reply.code(404).send({ error: 'Document file not found' });
    }

    const safeName = sanitizeFilename(file.filename || `document-${file.id}`);
    return reply
      .code(200)
      .header('Content-Type', file.mime_type)
      .header('Content-Disposition', `inline; filename="${safeName}"`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'no-store')
      .send(file.file_data);
  });

  // 3. Delete document from signed web vault
  app.delete('/api/vault/documents/:id', async (request, reply) => {
    const params = request.params as { id: string };
    const query = request.query as { token?: string };
    if (!isValidUuid(params.id)) {
      return reply.code(400).send({ error: 'Invalid document ID' });
    }

    const payload = verifyVaultToken(query.token);
    if (!payload || payload.scope !== 'vault') {
      return reply.code(401).send({ error: 'Invalid or expired vault token' });
    }

    const deleted = await docVault.deleteDocument(params.id, payload.uid);
    if (!deleted) {
      return reply.code(404).send({ error: 'Document not found' });
    }
    return reply.code(200).send({ deleted: true, id: deleted.id });
  });
}
