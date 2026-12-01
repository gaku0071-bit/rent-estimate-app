import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const source = await fs.readFile(new URL('../installer/windows/property-list-automation.nsi', import.meta.url), 'utf8');
const payload = source.indexOf('File /r "${SOURCE_ROOT}\\*"');
const registry = source.indexOf('WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion"');
assert(source.includes('AllowSkipFiles off'), 'Silent installation must not ignore locked files.');
assert(source.lastIndexOf('SetErrorLevel 21', payload) > source.indexOf('update_preflight_ok:'), 'Extraction abort must retain a nonzero exit code.');
assert(source.indexOf('IfErrors update_install_failed', payload) < registry, 'Extraction errors must be checked before registering the version.');
assert(source.indexOf('SetErrorLevel 0', registry) > registry, 'Success must not be reported before registration.');
assert(source.includes('SetErrorLevel 20'), 'Busy preflight exit code must be preserved.');
console.log('PASS: no skipped locked files; failure code before extraction; version registration only after copy checks.');
