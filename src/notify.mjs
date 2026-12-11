// Windows toast notifications.
//
// WinRT type projection is unavailable in PowerShell 7, so this shells out to
// Windows PowerShell 5.1 explicitly. Do not "simplify" it to plain `powershell`
// or `pwsh` — under 7 the ToastNotificationManager type cannot be found.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const PS5 = `${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;

// Any installed AppUserModelID works as the toast's identity; PowerShell's own
// is always present, which avoids shipping a registered shortcut.
const APP_ID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';

const xmlEscape = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

export async function toast(title, body, { silent = false } = {}) {
  const xml = `<toast${silent ? ' ' : ''}>
  <visual><binding template="ToastGeneric">
    <text>${xmlEscape(title)}</text>
    <text>${xmlEscape(body)}</text>
  </binding></visual>
  ${silent ? '<audio silent="true"/>' : ''}
</toast>`;

  // Base64 keeps quoting and newlines out of the command line entirely.
  const script = `
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType=WindowsRuntime]
$xml = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(xml, 'utf8').toString('base64')}'))
$doc = New-Object Windows.Data.Xml.Dom.XmlDocument
$doc.LoadXml($xml)
$t = New-Object Windows.UI.Notifications.ToastNotification $doc
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${APP_ID}').Show($t)
`;

  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  await run(PS5, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true });
}

// node src/notify.mjs "Title" "Body"   — manual test
if (process.argv[1]?.endsWith('notify.mjs')) {
  await toast(process.argv[2] ?? 'Semester Planner', process.argv[3] ?? 'Test notification');
  console.log('toast sent');
}
