// Laundry Timer. Check due timers and send the household's email alerts.
function installClock() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('clockKey')) {
    props.setProperty('clockKey', Utilities.getUuid() + Utilities.getUuid());
  }
  checkTimers();
  const installed = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'checkTimers');
  if (!installed) ScriptApp.newTrigger('checkTimers').timeBased().everyMinutes(1).create();
  console.log('Minute check installed.');
}

function checkTimers() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const notices = timerRequest('v1', {}).notices || [];
    const props = PropertiesService.getScriptProperties();
    let recent = JSON.parse(props.getProperty('sentTimers') || '[]');
    const sent = [];
    for (const n of notices) {
      const tag = n.id + '-' + n.kind;
      if (!recent.includes(tag)) {
        if (!Array.isArray(n.recipients) || !n.recipients.length) continue;
        if (MailApp.getRemainingDailyQuota() < n.recipients.length) break;
        const when = Utilities.formatDate(new Date(n.at), 'America/Chicago', 'MMM d, h:mm a z');
        MailApp.sendEmail({
          to: n.recipients[0], bcc: n.recipients.slice(1).join(',') || undefined,
          subject: n.subject, name: 'Laundry Timer',
          body: n.body + '\n' + when + '\n\nHousehold history\nhttps://laundry-timer.example/#/history'
        });
        recent = recent.concat(tag).slice(-80);
        props.setProperty('sentTimers', JSON.stringify(recent));
      }
      sent.push({id:n.id,kind:n.kind});
    }
    if (sent.length) timerRequest('ack', {sent:sent});
  } finally {
    lock.releaseLock();
  }
}

function timerRequest(mode, data) {
  const key = PropertiesService.getScriptProperties().getProperty('clockKey');
  if (!key) throw new Error('Run installClock first.');
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'Appliance Timer/' + ScriptApp.getScriptId());
  const result = UrlFetchApp.fetch('https://laundry-timer.example/api/clock', {
    method: 'post',
    headers: {'X-Clock-Project': Utilities.base64EncodeWebSafe(digest).replace(/=+$/, ''), 'X-Clock-Key': key, 'X-Clock-Mail':mode},
    payload: JSON.stringify(data), contentType: 'application/json', followRedirects: false, muteHttpExceptions: true
  });
  if (result.getResponseCode() !== 200 || !JSON.parse(result.getContentText()).ok) {
    throw new Error('Laundry Timer did not confirm the check (HTTP ' + result.getResponseCode() + ').');
  }
  return JSON.parse(result.getContentText());
}
