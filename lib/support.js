'use strict';
// Soporte: cada solicitud se guarda en el sistema y, si hay credenciales, se crea la incidencia en Jira.
//   JIRA_BASE_URL  https://tu-sitio.atlassian.net      JIRA_EMAIL  correo de la cuenta de Jira
//   JIRA_API_TOKEN token de API de Atlassian            JIRA_PROJECT  clave del proyecto (por defecto SCRUM)
//   JIRA_ISSUE_TYPE tipo de incidencia (por defecto Tarea)     SUPPORT_URL  portal al que apunta el enlace «Soporte»
const E = process.env;
const base = () => (E.JIRA_BASE_URL || '').replace(/\/+$/, '');
const jiraEnabled = () => !!(base() && E.JIRA_EMAIL && E.JIRA_API_TOKEN);
const portalUrl = () => E.SUPPORT_URL || (base() ? `${base()}/jira/software/projects/${E.JIRA_PROJECT || 'SCRUM'}/boards` : '');

async function createIssue({ subject, detail, kind, who }) {
  const body = { fields: {
    project: { key: E.JIRA_PROJECT || 'SCRUM' },
    issuetype: { name: E.JIRA_ISSUE_TYPE || 'Tarea' },
    summary: `[IncluAula · ${kind}] ${subject}`.slice(0, 250),
    labels: ['incluaula-soporte'],
    description: { type: 'doc', version: 1, content: [
      { type: 'paragraph', content: [{ type: 'text', text: detail }] },
      { type: 'paragraph', content: [{ type: 'text', text: `Reportado desde IncluAula por: ${who}` }] }] },
  } };
  const r = await fetch(`${base()}/rest/api/3/issue`, { method: 'POST', signal: AbortSignal.timeout(15000),
    headers: { authorization: 'Basic ' + Buffer.from(`${E.JIRA_EMAIL}:${E.JIRA_API_TOKEN}`).toString('base64'), 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Jira respondió ${r.status}${j.errorMessages ? ': ' + j.errorMessages.join(' ') : ''}`);
  return { key: j.key, url: `${base()}/browse/${j.key}` };
}
module.exports = { jiraEnabled, portalUrl, createIssue };
