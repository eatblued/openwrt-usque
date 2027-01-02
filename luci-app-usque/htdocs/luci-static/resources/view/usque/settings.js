'use strict';
'require view';
'require form';
'require uci';
'require ui';
'require usque.shared as shared';

/* ui.changes.apply() 不返回 Promise；等配置真正写入后再动服务 */
function applyChanges(checked) {
	return uci.changes().then(function (changes) {
		var list = (changes || {}).usque || [];
		if (!list.length) return [];

		return new Promise(function (resolve, reject) {
			var timer = window.setTimeout(function () {
				document.removeEventListener('uci-applied', done);
				reject(new Error('apply_timeout'));
			}, ((L.env.apply_rollback || 90) + 10) * 1000);
			function done() {
				window.clearTimeout(timer);
				resolve(list);
			}
			document.addEventListener('uci-applied', done, { once: true });
			ui.changes.apply(checked);
		});
	});
}

// Keep LuCI's own control responsible for dependencies, validation and UCI writes.
function segment(select) {
	var label = select.closest('.cbi-value').querySelector('.cbi-value-title');
	var group = E('div', { class: 'usque-segment', role: 'group', 'aria-label': label.textContent.trim() });
	var buttons = Array.from(select.options).map(function (option) {
		var button = E('button', { type: 'button' }, option.textContent);
		button.onclick = function () {
			if (select.disabled || option.disabled || select.value === option.value) return;
			select.value = option.value;
			select.dispatchEvent(new Event('change', { bubbles: true }));
		};
		group.appendChild(button);
		return button;
	});
	function sync() {
		buttons.forEach(function (button, i) {
			button.disabled = select.disabled || select.options[i].disabled;
			button.setAttribute('aria-pressed', String(select.selectedIndex === i));
		});
	}
	select.addEventListener('change', sync);
	select.classList.add('usque-source');
	select.after(group);
	sync();
}

return view.extend({
	addFooter: function() {
		if (!L.hasViewPermission()) return E([]);
		return E('div', { class: 'usque-settings-actions' }, [
			E('button', { type:'button', class:'btn', click:ui.createHandlerFn(this,'handleReset') }, _('Reset')),
			E('button', { type:'button', class:'btn primary', click:ui.createHandlerFn(this,'handleSaveApply') }, _('Save & Apply'))
		]);
	},

	load: function () {
		return Promise.all([uci.load('usque'), shared.readStatus()]);
	},

	render: function (data) {
		var self = this;
		self.state = data[1];
		self.busy = false;

		var m = new form.Map('usque');
		var s = m.section(form.NamedSection, 'main', 'usque');
		s.anonymous = true;
		s.addremove = false;

		var o = s.option(form.Flag, 'enabled', _('Enable and start at boot'));
		o.rmempty = false;

		o = s.option(form.ListValue, 'mode', _('Operating mode'));
		o.value('socks', _('SOCKS5'));
		o.value('tun', 'TUN');
		o.rmempty = false;
		o = s.option(form.Value, 'bind', _('Listen address'));
		o.retain = true;
		o.depends('mode', 'socks');
		o.datatype = 'ipaddr("nomask")';
		o.default = '0.0.0.0';
		o.rmempty = false;

		o = s.option(form.Value, 'port', _('Listen port'));
		o.retain = true;
		o.depends('mode', 'socks');
		o.datatype = 'port';
		o.rmempty = false;
		o = s.option(form.Value, 'ifname', _('TUN device'));
		o.retain = true;
		o.depends('mode', 'tun');
		o.rmempty = false;
		o.validate = self.validateInterface;
		o = s.option(form.Flag, 'route_lan', _('Route LAN IPv4'));
		o.retain = true;
		o.depends('mode', 'tun');
		o.rmempty = false;

		o = s.option(form.Value, 'lan_device', _('LAN device'));
		o.retain = true;
		o.depends({ mode: 'tun', route_lan: '1' });
		o.rmempty = false;
		o.validate = self.validateInterface;

		o = s.option(form.Flag, 'route_dns', _('Route LAN DNS into the tunnel'));
		o.retain = true;
		o.depends({ mode: 'tun', route_lan: '1' });
		o.rmempty = false;

		o = s.option(form.ListValue, 'endpoint', _('Endpoint address'));
		o.value('ipv4', 'IPv4');
		o.value('ipv6', 'IPv6');
		o.default = 'ipv4';
		o.rmempty = false;
		o.cfgvalue = function (section) {
			var old = uci.get('usque', section, 'endpoint') || '';
			return old === 'ipv6' || old === 'auto6' || old.includes(':') ? 'ipv6' : 'ipv4';
		};

		o = s.option(form.Value, 'device_name', _('Registration device name'));
		o.rmempty = false;

		o.validate = function (section, value) {
			return /^[A-Za-z0-9._-]{1,32}$/.test(value || '')
				? true
				: _('Use 1–32 letters, numbers, dots, underscores or hyphens.');
		};

		self.map = m;
		return m.render().then(function (formNode) {
			var body = E('section', { class: 'usque-card usque-settings' }, [formNode]);
			var title = E('h3', {}, [shared.icon('sliders'), _('Basic settings')]);
			formNode.querySelectorAll('.cbi-value select').forEach(segment);
			var first = formNode.querySelector('.cbi-value');
			if (first) {
				first.classList.add('usque-settings-head');
				first.prepend(title);
			} else body.prepend(title);
			formNode.querySelectorAll('input[type="checkbox"]').forEach(function (input) {
				input.classList.add('usque-switch');
				input.setAttribute('role', 'switch');
				var row = input.closest('.cbi-value');
				if (!row) return;
				row.classList.add('usque-flag');
				var label = row.querySelector('.cbi-value-title');
				if (label) input.setAttribute('aria-label', label.textContent.trim());
			});
			return shared.page(self.state.ui_version, body);
		});
	},

	validateInterface: function (section, value) {
		return /^[A-Za-z][A-Za-z0-9._-]{0,14}$/.test(value || '')
			? true
			: _('Start with a letter and use at most 15 letters, numbers, dots, underscores or hyphens.');
	},

	handleSaveApply: function (ev) {
		var self = this;
		if (self.busy) return Promise.resolve();
		self.busy = true;
		return self
			.handleSave(ev)
			.then(function () {
				return applyChanges(true);
			})
			.then(async function (list) {
				if (!list.length) return shared.notify(_('No changes'));
				if (list.some(function (c) { return c[2] !== 'device_name'; })) {
					var enabled = uci.get('usque', 'main', 'enabled') === '1';
					if (list.some(function (c) { return c[2] === 'enabled'; })) {
						await shared.init(enabled ? 'enable' : 'disable');
						var state = await shared.readStatus();
						if (state.unavailable) throw new Error('service_failed');
						if (enabled && !state.running) await shared.init('start');
						if (!enabled && state.running) await shared.init('stop');
						await shared.waitForService(enabled);
					}
					// procd reload applies runtime changes once, without starting a manually stopped instance.
				}
				shared.notify(_('Settings applied.'));
			})
			.catch(function (error) {
				shared.notify(
					shared.errors[error && error.message] ||
						_('The operation failed. Your settings are kept. Refresh the status and try again.'),
					true
				);
			})
			.finally(function () {
				self.busy = false;
			});
	}
});
