#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
. /usr/share/usque/lib.sh
CONF=/etc/usque/config.json
LOCK=/var/lock/usque-register.lock
umask 077
mkdir -p /etc/usque /var/lock
chmod 700 /etc/usque
exec 9> "$LOCK"
flock -n 9 || {
	echo busy
	exit 1
}

if [ -f "$CONF" ] && [ "${1:-}" != force ]; then
	echo exists
	exit 2
fi

raw=$(uci -q get usque.main.device_name || true)
name=$(printf '%s' "$raw" | tr -cd 'A-Za-z0-9._-' | cut -c1-32)
[ -n "$name" ] || name=OpenWrt
tmpdir=$(mktemp -d /etc/usque/.register.XXXXXX)
restore=0
cleanup() {
	trap - EXIT HUP INT TERM
	if [ "$restore" = 1 ]; then
		if [ -f "$tmpdir/old" ]; then
			mv -f "$tmpdir/old" "$CONF" || { echo restore_failed; exit 3; }
		else
			rm -f "$CONF"
		fi
		/etc/init.d/usque restart 9>&- >/dev/null 2>&1 || echo restart_failed
	fi
	rm -rf "$tmpdir"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
tmpconf=$tmpdir/config.json
if ! timeout -k 2 20 /usr/bin/usque -c "$tmpconf" register -a -n "$name" > /dev/null 2>&1; then
	echo failed
	exit 1
fi
[ -s "$tmpconf" ] || {
	echo failed
	exit 1
}
for field in id private_key access_token; do
	value=$(jsonfilter -i "$tmpconf" -e "@.$field" 2> /dev/null || true)
	[ -n "$value" ] && [ "$value" != null ] || {
		echo failed
		exit 1
	}
done
family=$(uci -q get usque.main.endpoint || true)
account_endpoint "$family" "$tmpconf" || {
	echo failed
	exit 1
}
chmod 600 "$tmpconf"
active=0
state=$(ubus call service list '{"name":"usque"}') || exit 1
if [ "$(jsonfilter -s "$state" -e '@.usque.instances.core.running' || true)" = true ]; then
	active=1
	if [ -f "$CONF" ]; then cp -p "$CONF" "$tmpdir/old"; fi
	restore=1
fi
mv -f "$tmpconf" "$CONF"
if [ "$active" = 1 ]; then
	/etc/init.d/usque restart 9>&- >/dev/null 2>&1 || exit 1
	tries=0
	while ! /usr/share/usque/status.sh ready; do
		tries=$((tries+1))
		[ "$tries" -lt 12 ] || exit 1
		sleep 1
	done
	sleep 1
	/usr/share/usque/status.sh ready || exit 1
fi
restore=0
echo ok
