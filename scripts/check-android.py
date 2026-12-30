"""Validate Expo's generated Android project. Optional local compile is offline and unsigned."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from xml.etree import ElementTree as ET


def require(condition, message):
    if not condition:
        raise SystemExit(message)


root = Path(__file__).resolve().parent.parent
native = root / 'android'
app = native / 'app'
require(sys.argv[1:] in ([], ['--compile']), 'Only --compile is supported')
require(not native.is_symlink() and not app.is_symlink(), 'Use a disposable, generated project')
config = json.loads((root / 'app.json').read_text())['expo']['android']
manifest = ET.parse(app / 'src/main/AndroidManifest.xml').getroot()
gradle = (app / 'build.gradle').read_text()
key = '{http://schemas.android.com/apk/res/android}'
tools = '{http://schemas.android.com/tools}'
package = 'com.familybridgeapp.app'
require(config['package'] == package and re.search(
    r"""\bapplicationId\s*(?:=\s*)?['"]com\.familybridgeapp\.app['"]""", gradle), 'Wrong application ID')
require('FamilyBridge Android release guard' in gradle and 'ANDROID_VERSION_CODE' in gradle,
        'Release version check missing')
grants = set()
removed = set()
for entry in manifest.findall('uses-permission'):
    target = removed if entry.get(tools + 'node') == 'remove' else grants
    target.add(entry.get(key + 'name'))
for name in ('POST_NOTIFICATIONS', 'RECORD_AUDIO'):
    permission = 'android.permission.' + name
    require(permission in grants and permission not in removed, 'Missing permission ' + name)
for permission in config['blockedPermissions']:
    require(permission in removed and permission not in grants, 'Missing permission block ' + permission)
links = set()
for intent in manifest.findall('./application/activity/intent-filter'):
    if intent.get(key + 'autoVerify') != 'true':
        continue
    actions = {element.get(key + 'name') for element in intent.findall('action')}
    categories = {element.get(key + 'name') for element in intent.findall('category')}
    require('android.intent.action.VIEW' in actions and
            {'android.intent.category.BROWSABLE', 'android.intent.category.DEFAULT'} <= categories,
            'Incomplete App Link intent')
    for item in intent.findall('data'):
        links.add(tuple(item.get(key + field) for field in ('scheme', 'host', 'pathPrefix')))
require(links == {('https', 'familybridgeapp.com', path) for path in ('/join/', '/connect/')},
        'Incorrect generated invitation routes')
require(any(meta.get(key + 'name') == 'com.google.firebase.messaging.default_notification_channel_id'
            and meta.get(key + 'value') == 'familybridge'
            for meta in manifest.findall('./application/meta-data')), 'Wrong default push channel')
print('Generated Android app manifest, links, channel, package and version guard passed.', flush=True)

if '--compile' in sys.argv:
    # Explicit installed Gradle avoids wrapper distribution downloads. Require an
    # offline runner with dedicated caches and an empty disposable build tree.
    for name in ('GRADLE_USER_HOME', 'JAVA_HOME', 'ANDROID_HOME', 'GRADLE_HOME'):
        require(name in os.environ and Path(os.environ[name]).is_absolute()
                and Path(os.environ[name]).is_dir(), 'Missing local ' + name)
    binary = Path(os.environ['GRADLE_HOME']) / 'bin/gradle'
    props = (native / 'gradle/wrapper/gradle-wrapper.properties').read_text()
    expected = re.search(r'gradle-([0-9.]+)-(?:bin|all)\.zip', props)
    require(expected and binary.is_file(), 'Install the project Gradle distribution in the offline runner')
    require(not (app / 'build').exists() and not list(app.rglob('google-services.json')),
            'Only a clean synthetic prebuild may be compiled')
    env = {k: os.environ[k] for k in ('JAVA_HOME', 'ANDROID_HOME', 'GRADLE_USER_HOME', 'GRADLE_HOME', 'PATH', 'HOME')}
    env.update(CI='1', EXPO_NO_DOTENV='1', EXPO_NO_TELEMETRY='1', EXPO_OFFLINE='1',
               EXPO_PUBLIC_DEMO_ONLY='1', NODE_ENV='development', ANDROID_SDK_ROOT=env['ANDROID_HOME'])
    base = [str(binary), '--offline', '--no-daemon', '--no-scan', '--no-watch-fs', '--console=plain',
            '-PreactNativeArchitectures=arm64-v8a']
    def run(args, capture=False):
        return subprocess.run(base + args, cwd=native, check=True, text=True, env=env,
                              stdout=subprocess.PIPE if capture else None).stdout
    version = run(['--version'], True)
    require(('Gradle ' + expected.group(1)) in version.splitlines(), 'Installed Gradle does not match project')
    targets = [':app:compileDebugKotlin', ':app:compileDebugJavaWithJavac', ':app:buildCMakeDebug[arm64-v8a]']
    plan = run(['--dry-run'] + targets, True)
    names = [line.split()[0] for line in plan.splitlines() if line.startswith(':')]
    require(set(targets) <= set(names), 'Missing compile target')
    for task in names:
        require(not re.search('release|signing|keystore|publish|upload|install|assemble|package.*(?:apk|bundle)|^bundle.*debug$',
                              task.split(':')[-1], re.I), 'Unexpected task ' + task)
    run(targets)
    for pattern in ('*.apk', '*.aab', '*.jks', '*.keystore'):
        require(not any((app / 'build').rglob(pattern)), 'Unexpected packaging or signing output')
    print('ARM64 compile targets completed. No device or Play checks performed.')
