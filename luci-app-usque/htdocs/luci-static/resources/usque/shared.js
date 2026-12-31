'use strict';
'require fs';
'require ui';
'require poll';
'require baseclass';

var shapes = {
	external: 'M14 4h6v6m0-6L10 14m0-9H4v15h15v-6',
	sliders: 'M4 7h4m5 0h7M4 17h9m5 0h2M8 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M13 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
	log: 'M5 3h10l4 4v14H5ZM9 11h6m-6 5h6',
	refresh: 'M3 11a9 9 0 1 1 2 7M3 4v7h7',
	pkg: 'M12 3 3 8v9l9 5 9-5V8ZM3 8l9 5 9-5m-9 5v9M7.5 5.5l9 5',
	user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2',
	route: 'M4 6h12l-3-3m3 3-3 3M20 18H8l3-3m-3 3 3 3',
	globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',
	start: 'M6 4l13 8-13 8Z',
	stop: 'M6 5h12q1 0 1 1v12q0 1-1 1H6q-1 0-1-1V6q0-1 1-1Z'
};

function icon(name, size) {
	var ns = 'http://www.w3.org/2000/svg';
	var svg = document.createElementNS(ns, 'svg');
	var path = document.createElementNS(ns, 'path');
	var attrs = { viewBox: '0 0 24 24', width: size || 18, height: size || 18,
		fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round',
		'stroke-linejoin': 'round', 'aria-hidden': 'true', 'class': 'usque-icon' };
	Object.keys(attrs).forEach(function (k) { svg.setAttribute(k, attrs[k]); });
	path.setAttribute('d', shapes[name]);
	svg.appendChild(path);
	return svg;
}

var errors = {
	account_missing: _('Register an account before starting Usque.'),
	account_invalid: _('The saved account is incomplete. Register again or restore a valid account.'),
	register_failed: _('Registration failed. Your previous account has been kept.'),
	register_busy: _('Another registration is in progress. Try again shortly.'),
	lock_busy: _('Another network change is in progress. Try again shortly.'),
	invalid_mode: _('Choose SOCKS5 or TUN mode.'),
	invalid_bind: _('The listen address is invalid.'),
	invalid_port: _('Choose a port between 1 and 65535.'),
	invalid_interface: _('The network device name is invalid.'),
	interface_conflict: _('The selected device is already used by another network.'),
	lan_missing: _('The selected LAN device does not exist.'),
	lan_zone_mismatch: _('The selected device is not in the firewall LAN zone.'),
	route_conflict: _('The policy route or packet mark is already in use.'),
	firewall_conflict: _('A firewall section with the same name belongs to another configuration.'),
	firewall_failed: _('The firewall could not be applied. Check the firewall configuration.'),
	dns_failed: _('The tunnel DNS resolver could not start. LAN IPv4 routing was rolled back.'),
	invalid_endpoint: _('The account has no valid address for the selected IP family.'),
	route_failed: _('The tunnel route could not be applied.'),
	not_running: _('Service is not running.'),
	tun_missing: _('The TUN device is not ready yet.'),
	configuration_changed: _('Settings changed. Restart Usque to apply them.'),
	unknown: _('The operation failed. Check the service and network configuration.')
};

function readJSON(result) {
	if (!result || result.code !== 0 || !result.stdout) throw new Error('rpc_failed');
	var value = JSON.parse(result.stdout);
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('rpc_failed');
	return value;
}

function message(code) {
	return errors[code] || errors.unknown;
}

function notify(text, danger) {
	ui.addNotification(null, E('p', {}, text), danger ? 'danger' : 'info');
}

function setText(node, text) {
	if (node && node.textContent !== text) node.textContent = text;
}

function hostTheme() {
	var node = document.getElementById('maincontent') || document.body;
	while (node) {
		var color = getComputedStyle(node).backgroundColor;
		var rgb = /^rgba?\(/.test(color) && color.match(/[\d.]+/g);
		if (rgb && (rgb.length < 4 || +rgb[3] > 0.5))
			return +rgb[0] * 0.299 + +rgb[1] * 0.587 + +rgb[2] * 0.114 < 120 ? 'dark' : 'light';
		node = node.parentElement;
	}
	return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function init(action) {
	return fs.exec('/etc/init.d/usque', [action]).then(function (result) {
		if (!result || result.code !== 0) throw new Error('service_failed');
	});
}

function waitForService(running, attempt) {
	return fs
		.exec('/usr/share/usque/status.sh')
		.then(readJSON)
		.then(function (state) {
			var ready = running
				? state.running && (state.mode !== 'socks' || state.listener !== false) && (state.mode !== 'tun' || (state.tun_present && (!state.lan_routing || state.route_ready)))
				: !state.running;
			if (ready && (!running || !state.error)) return;
			// 启动初期 TUN 尚未建好属于过渡态，非致命错误
			var fatal = state.error && !(running && state.error === 'tun_missing');
			if (fatal || (attempt || 0) >= 16) {
				if (running && state.running && !state.error) throw new Error('route_failed');
				throw new Error(state.error || 'not_running');
			}
			return new Promise(function (resolve) {
				window.setTimeout(resolve, 300);
			}).then(function () {
				return waitForService(running, (attempt || 0) + 1);
			});
		});
}

function readStatus() {
	return fs
		.exec('/usr/share/usque/status.sh')
		.then(readJSON)
		.catch(function () {
			return { unavailable: true };
		});
}

function page(version, body) {
	return E('div', { class: 'usque-app', 'data-theme': hostTheme() }, [
		E('link', {
			rel: 'stylesheet',
			href: L.resource('view/usque/usque.css') + '?v=' + encodeURIComponent(version || 'development')
		}),
		body
	]);
}

return baseclass.extend({
	icon: icon,
	errors: errors,
	message: message,
	notify: notify,
	setText: setText,
	hostTheme: hostTheme,
	init: init,
	waitForService: waitForService,
	readStatus: readStatus,
	poll: poll,
	page: page
});
