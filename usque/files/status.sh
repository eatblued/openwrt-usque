#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
. /usr/share/usque/lib.sh
CONF=/etc/usque/config.json
registered=false
running=false
tun_present=false
route_ready=false
version=
mode=unknown
error=
lan_routing=false
dns_routing=false
ui_version=$(tr -cd '0-9A-Za-z._+-' < /usr/share/luci-app-usque/version 2> /dev/null || true)

if [ -f "$CONF" ]; then
	id=$(jsonfilter -i "$CONF" -e '@.id' 2> /dev/null || true)
	key=$(jsonfilter -i "$CONF" -e '@.private_key' 2> /dev/null || true)
	token=$(jsonfilter -i "$CONF" -e '@.access_token' 2> /dev/null || true)
	if [ -n "$id" ] && [ -n "$key" ] && [ -n "$token" ] && [ "$id" != null ] && [ "$key" != null ] && [ "$token" != null ]; then
		registered=true
	else
		error=account_invalid
	fi
else
	error=account_missing
fi

mode=$(uci -q get usque.main.mode 2> /dev/null || echo unknown)
case "$mode" in socks | tun) : ;; *)
	mode=unknown
	if [ -z "$error" ]; then error=invalid_mode; fi
	;;
esac
uci -q get usque.main.route_lan 2> /dev/null | grep -qx 1 && lan_routing=true || true
# 版本由包写入文件；页面每 5 秒轮询一次，不能每次都去启动核心
version=$(tr -cd '0-9A-Za-z._+-' < /usr/share/usque/version 2> /dev/null || true)
endpoint_used=
family=$(uci -q get usque.main.endpoint 2>/dev/null || true)
if [ "$registered" = true ]; then
	if account_endpoint "$family" "$CONF"; then endpoint_used=$endpoint
	else error=invalid_endpoint; fi
fi
if [ -z "$version" ]; then
	raw=$(/usr/bin/usque -c '' version 2> /dev/null | sed -n 's/^usque version: //p' | head -n 1 || true)
	version=$(printf '%s' "$raw" | tr -cd '0-9A-Za-z._+-')
fi

service_json=$(ubus call service list '{"name":"usque"}' 2> /dev/null || true)
core_running=$(printf '%s' "$service_json" | jsonfilter -e '@.usque.instances.core.running' 2> /dev/null || true)
[ "$core_running" = true ] && running=true || true
listener=false; dual=false; retrying=false
bind=$(uci -q get usque.main.bind || echo 0.0.0.0)
port=$(uci -q get usque.main.port || echo 1080)
valid_bind "$bind" || bind=''
if valid_port "$port"; then port=$(normalize_port "$port"); else port=0; fi
ifname=$(uci -q get usque.main.ifname || echo usque)
case "$ifname" in *[!a-zA-Z0-9_.-]*) ifname=usque;; esac
if [ "$mode" = socks ] && [ "$running" = true ]; then
 pid=$(printf '%s' "$service_json" | jsonfilter -e '@.usque.instances.core.pid' 2>/dev/null || true)
 socket=$(netstat -lntp 2>/dev/null | awk -v p="$pid/usque" -v end=":$port" '$7==p && $6=="LISTEN" && $4 ~ (end "$") {print $4;exit}')
 [ -z "$socket" ] || listener=true
 if [ "$socket" = ":::$port" ] && [ "$(cat /proc/sys/net/ipv6/bindv6only)" = 0 ]; then dual=true; fi
elif [ "$running" = false ]; then
 if printf '%s' "$service_json" | jsonfilter -e '@.usque.instances.core.respawn' 2>/dev/null | grep -q .; then retrying=true; fi
fi
if [ "$mode" = tun ]; then
	[ -d "/sys/class/net/$ifname" ] && tun_present=true || true
	if [ "$running" = true ] && [ "$tun_present" = true ] && ip -4 route show table 257 | grep -q "default dev $ifname"; then route_ready=true; fi
fi
if [ "$mode" = tun ] && [ "$running" = true ] && [ "$tun_present" != true ]; then error=tun_missing; fi

# DNS 接管只在服务真的跑起来时才算数
if [ "$mode" = tun ] && [ "$running" = true ] && [ "$lan_routing" = true ] &&
	uci -q get usque.main.route_dns 2> /dev/null | grep -qx 1 && dns_alive; then
	dns_routing=true
fi
if [ "$running" = false ] && [ -s /var/run/usque/error ]; then
	last_error=$(cat /var/run/usque/error)
	case "$last_error" in invalid_mode | invalid_interface | invalid_bind | invalid_port | route_failed | firewall_failed | lan_zone_mismatch | dns_failed) error=$last_error ;; esac
fi
if [ "${1:-}" = ready ]; then
	[ "$registered" = true ] && [ "$running" = true ] && [ -z "$error" ] || exit 1
	case "$mode" in
		socks) [ "$listener" = true ] ;;
		tun) [ "$tun_present" = true ] && [ "$route_ready" = true ] ;;
		*) exit 1 ;;
	esac
	exit $?
fi
printf '{"bind":"%s","port":%s,"ifname":"%s","listener":%s,"dual":%s,"retrying":%s,' "$bind" "$port" "$ifname" "$listener" "$dual" "$retrying"
printf '"registered":%s,"running":%s,"version":"%s","ui_version":"%s","mode":"%s","tun_present":%s,"route_ready":%s,"lan_routing":%s,"dns_routing":%s,"error":"%s","endpoint":"%s"}\n' "$registered" "$running" "$version" "$ui_version" "$mode" "$tun_present" "$route_ready" "$lan_routing" "$dns_routing" "$error" "$endpoint_used"
