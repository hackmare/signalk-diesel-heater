# Upgrade an existing OpenPlotter installation to Diesel Heaters 0.2.0

This guide targets the systemd service running as the local user with
`~/diesel-heater/.venv` and `~/diesel-heater/private/config.json`. It updates
the separate Python controller and Bluetooth connector first, then the Signal K
plugin. Keep the existing token, PIN files and Signal K settings.
Signal K Server itself needs only a restart after the plugin update.

## 1. Check the installation

Run each block on OpenPlotter. Stop if a check fails. Choose a maintenance
period with no upcoming scheduled actions and no active maintenance run.
Keep the physical controller accessible. The heater can continue operating
while the service is stopped. A missed stop can leave it running.

```bash
cd ~/diesel-heater
systemctl show diesel-heater-controller -p User -p WorkingDirectory -p ExecStart
systemctl is-active diesel-heater-controller signalk
.venv/bin/python --version
.venv/bin/python -m pip show diesel-heater-controller diesel-heater-hcalory-ble
df -h .
```

Check that both services are active and that the controller uses this
directory, virtual environment and configuration. Python 3.11 or later,
Git, internet access for staging, sudo for systemd and room for a full
copy of the private directory and virtual environment are needed.
Record the displayed heater names, target, enabled state and saved schedule.
Keep backup files private.

## 2. Stage the controller and back up the installation

The controller version string can be the same across source revisions.
This builds the exact reviewed commit before interrupting Bluetooth.
The configuration check requires the database inside the private directory.
If it is elsewhere, arrange a backup of that database before proceeding.

```bash
bash <<'UPGRADE'
set -eu
umask 077
cd "$HOME/diesel-heater"
.venv/bin/python - <<'PY'
import json, pathlib, sys
assert sys.version_info >= (3, 11)
folder = pathlib.Path("private").resolve()
db = pathlib.Path(json.loads((folder / "config.json").read_text())["database"]).resolve(strict=True)
if not db.is_relative_to(folder) or not db.is_file():
    raise SystemExit("Database outside backup directory")
import diesel_heater_hcalory_ble
PY
stage=$(mktemp -d "$PWD/upgrade-0.2.0-XXXXXXXX")
echo "Keep this backup path for rollback: $stage"
commit=d730681243fef0f667ffb8ec15723d43e77a0924
git clone -q https://github.com/hackmare/diesel-heater-controller.git "$stage/src"
git -C "$stage/src" checkout -q --detach "$commit"
test "$(git -C "$stage/src" rev-parse HEAD)" = "$commit"
.venv/bin/python -m pip wheel --no-deps -w "$stage" "$stage/src"
connector_commit=e9921e4d90ab0ca270411d706a9fd47d60375e14
git clone -q https://github.com/hackmare/diesel-heater-hcalory-ble.git "$stage/connector"
git -C "$stage/connector" checkout -q --detach "$connector_commit"
test "$(git -C "$stage/connector" rev-parse HEAD)" = "$connector_commit"
.venv/bin/python -m pip wheel --no-deps -w "$stage" "$stage/connector"
sudo -v
sudo systemctl stop diesel-heater-controller
trap 'sudo systemctl start diesel-heater-controller' EXIT
cp -a .venv private "$stage/"
if ! .venv/bin/python -m pip install --no-deps --force-reinstall "$stage"/diesel_heater_controller-*.whl "$stage"/diesel_heater_hcalory_ble-*.whl ||
   ! .venv/bin/python -m pip check ||
   ! .venv/bin/python -c 'import diesel_heater_controller.profiles, diesel_heater_hcalory_ble'
then
    mv .venv "$stage/failed-venv"
    cp -a "$stage/.venv" .venv
    echo "Installation failed. Restored previous virtual environment."
    exit 1
fi
UPGRADE
```

## 3. Verify the local controller

Allow time for Bluetooth to reconnect. This check uses the existing secret
locally and prints only selected fields. It sends no heater commands.

```bash
cd ~/diesel-heater
.venv/bin/python - <<'PY'
import json, pathlib, urllib.request
cfg = json.loads(pathlib.Path("private/config.json").read_text())
def get(path):
    req = urllib.request.Request(
        "http://127.0.0.1:%s/v1/heaters" % cfg.get("port", 8765) + path,
        headers={"Authorization": "Bearer " + cfg["token"]})
    with urllib.request.urlopen(req, timeout=5) as res:
        return json.load(res)
for h in get(""):
    name = h["heaterId"]
    library = get("/" + name + "/profiles")
    profile = get("/" + name + "/profile")
    print(name, h["connected"], h["state"], h.get("targetC"), library["active"],
          profile["enabled"], profile["zone"], len(profile["entries"]))
PY
```

Confirm each expected heater reconnects, its target matches the panel and
the original profile appears as **Default** on first upgrade. If a check
fails, inspect `sudo journalctl -u diesel-heater-controller -n 30 --no-pager`
before changing anything else.

## 4. Update the plugin after publication

In Signal K, open **App Store → Updates**, find **Diesel Heaters** and
confirm version **0.2.0** is offered. Install the update and restart
Signal K when it finishes. Refresh the dashboard, check recent telemetry
and compare the saved schedule with your earlier record. Verify every
heater separately. Creating a blank inactive profile is a way to test
the editor without activating it.

## Rollback

If the new controller fails, stop the service. Use the exact backup path
printed in step 2. Preserve the failed installation separately. Restoring
the database discards later changes from the active copy, including any
new schedules and command history. Review the original schedule before
restarting. Never reinitialize the configuration or paste secrets into logs.

```bash
bash <<'ROLLBACK'
set -eu
umask 077
cd "$HOME/diesel-heater"
read -r -p "Full backup path: " stage </dev/tty
test -x "$stage/.venv/bin/heaterctl"
test -f "$stage/private/config.json"
failed=$(mktemp -d "$PWD/pre-rollback-XXXXXXXX")
sudo systemctl stop diesel-heater-controller
mv .venv private "$failed/"
cp -a "$stage/.venv" "$stage/private" .
echo "Review the restored schedule before starting the service."
ROLLBACK
```

After review, run `sudo systemctl start diesel-heater-controller` and
verify the original dashboard readings. The old controller may lack
the named profile endpoint. The plugin retains its single-profile editor
for older controllers.
