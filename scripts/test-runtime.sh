#!/bin/sh
# No live account, networking, or host configuration changes.
set -eu
cd "$(dirname "$0")/.."
. ./usque/files/lib.sh
jsonfilter() {
	case "$4" in
		@.endpoint_v4) echo 192.0.2.99 ;;
		@.endpoint_v6) echo 2001:db8::88 ;;
		*) return 1 ;;
	esac
}
for fam in '' ipv4 198.51.100.23;do
	account_endpoint "$fam" fake
	test "$endpoint" = 192.0.2.99
	test "$use_ipv6" = 0
done
for fam in ipv6 auto6 2001:db8::123;do
	account_endpoint "$fam" fake
	test "$endpoint" = 2001:db8::88
	test "$use_ipv6" = 1
done
if account_endpoint broken fake;then exit 1;fi
jsonfilter() { echo null; }
if account_endpoint ipv6 fake;then exit 1;fi
echo "account cases passed"
dir=$(mktemp -d)
trap 'rm -f "$dir"/run "$dir"/read "$dir"/usque.log "$dir"/usque.log.1 "$dir"/usque.log.2; rmdir "$dir"' EXIT
sed -e "s|/tmp/usque.log|$dir/usque.log|g;s|/var/run/|$dir/|g;s|/usr/bin/usque|/bin/sh|g;s/= 0:1/= $(id -u):1/" usque/files/run-logged.sh > "$dir/run"
sed -e "s|/tmp/usque.log|$dir/usque.log|g;s/= 0:1/= $(id -u):1/" usque/files/logs.sh > "$dir/read"
sh "$dir/run" -c 'echo "2026/12/30 17:05:00 UTC tunnel ready";echo "error: test" >&2;sleep 2' &
pid=$!
sleep 1
grep -q 'info tunnel ready' "$dir/usque.log"
grep -q 'error error: test' "$dir/usque.log"
wait "$pid"
sh "$dir/run" -c 'awk "BEGIN{for(i=0;i<8700;i++)printf \"%01150d\\n\",i}"; echo "token=PRIVATE"; echo "warning: final"'
i=0
until grep -q 'warn warning: final' "$dir/usque.log";do
	i=$((i+1));test "$i" -lt 5;sleep 1
done
for path in "$dir"/usque.log "$dir"/usque.log.1 "$dir"/usque.log.2; do
	test -s "$path"
	test "$(wc -c < "$path")" -le 2097152
	test "$(stat -c %a "$path")" = 600
	ls -l "$path"
done
test "$(sh "$dir/read"|wc -l)" -eq 200
if grep -q PRIVATE "$dir"/usque.log*;then exit 1;fi
sh "$dir/run" -c 'echo "[DEBUG] no error"; echo "[WARN] failed";sleep 1'
grep -F 'debug [DEBUG] no error' "$dir/usque.log"
grep -F 'warn [WARN] failed' "$dir/usque.log"
printf 'info newest\n' >"$dir/usque.log"
test "$(sh "$dir/read"|wc -l)" -eq 200
test "$(sh "$dir/read"|tail -1)" = 'info newest'
echo "runtime checks passed"
