'use strict';
'require view';
'require fs';
'require ui';
'require usque.shared as shared';

return view.extend({
	load: function () {
		return shared.readStatus();
	},

	refresh: function () {
		var self = this;
		var request = ++self.statusRequest;
		return shared.readStatus().then(function (state) {
			if (request !== self.statusRequest) return;
			self.state = state;
			self.drawStatus();
		});
	},

	drawStatus: function () {
		if (!this.statusNode) return;
		var st = this.state || {};
		var tone = 'idle',
			title = _('Ready when you are'),
			detail = _('Register an account, then enable Usque in Settings.');
		if (st.unavailable) {
			tone = 'error';
			title = _('Status unavailable');
			detail = _('Could not read service status. Refresh to try again.');
		} else if (
			st.error &&
			st.error !== 'none' &&
			st.error !== 'not_registered' &&
			st.error !== 'account_missing' &&
			st.error !== 'service_stopped'
		) {
			tone = 'error';
			title = _('Needs attention');
			detail = shared.message(st.error);
		} else if (st.running) {
			tone = 'running';
			title = _('Usque is running');
			detail = '';
		} else if (st.registered) {
			title = _('Stopped');
			detail = '';
		}
		if (!st.unavailable && !st.error && st.retrying) { tone = 'pending'; title = _('Reconnecting'); }
		if (st.running && st.mode === 'socks' && st.listener === false) {
			this.since = this.since || Date.now();
			tone = Date.now() - this.since > 15000 ? 'error' : 'pending';
			title = tone === 'error' ? _('Not listening') : _('Starting');
		} else this.since = 0;
		this.statusNode.dataset.tone = tone;
		var addr = st.bind || '—';
		if (addr.includes(':')) addr = '[' + addr + ']';
		shared.setText(this.statusNode.querySelector('[data-status="bind"]'), st.mode === 'tun'
			? _('TUN device name') + '　' + (st.ifname || '—')
			: _('Listen address') + '　' + (st.port ? addr + ':' + st.port : '—') + (st.dual ? ' · ' + _('Dual stack') : ''));
		shared.setText(this.statusNode.querySelector('[data-status="title"]'), title);
		var note = this.statusNode.querySelector('[data-status="detail"]');
		note.hidden = !detail;
		shared.setText(note, detail);
		shared.setText(
			this.statusNode.querySelector('[data-status="account"]'),
			st.unavailable ? _('Unknown') : st.registered ? _('Registered') : _('Not registered')
		);
		shared.setText(
			this.statusNode.querySelector('[data-status="scope"]'),
			st.unavailable
				? _('Unknown')
				: st.mode === 'tun'
					? st.lan_routing
						? st.route_ready
							? st.dns_routing
								? _('LAN IPv4 + DNS')
								: _('LAN IPv4')
							: _('Waiting for TUN')
						: _('Manual TUN access')
					: _('SOCKS5')
		);
		shared.setText(this.statusNode.querySelector('[data-status="version"]'), st.version || '-');
		shared.setText(this.statusNode.querySelector('[data-status="endpoint"]'), _('Endpoint address') + '　' + (st.endpoint || '—'));
		this.restartButton.disabled = this.busy || !st.running;
		// 手动启停只影响本次运行，和开机自启无关，所以不看 enabled
		this.powerButton.disabled = this.busy || st.unavailable || (!st.running && (!st.registered || st.error === 'invalid_endpoint'));
		var action = st.running ? 'stop' : 'start';
		if (L.hasViewPermission() === false) this.registerButton.hidden = this.restartButton.hidden = this.powerButton.hidden = true;
		if (this.powerButton.dataset.action !== action) {
			this.powerButton.dataset.action = action;
			this.powerButton.replaceChildren(shared.icon(action, 16), st.running ? _('Stop') : _('Start'));
		}
		this.registerButton.disabled = this.busy || st.unavailable;
		this.registerButton.textContent = st.registered ? _('Replace account') : _('Register account');
	},

	runAction: function (button, action) {
		var self = this;
		if (self.busy) return Promise.resolve();
		self.statusRequest++;
		self.busy = true;
		button.classList.add('is-busy');
		self.drawStatus();
		return Promise.resolve()
			.then(action)
			.catch(function (error) {
				shared.notify(
					shared.errors[error && error.message] ||
						_('The operation failed. Your settings are kept. Refresh the status and try again.'),
					true
				);
			})
			.finally(function () {
				self.busy = false;
				button.classList.remove('is-busy');
				return self.refresh();
			});
	},

	register: function () {
		var self = this,
			replacing = !!self.state.registered;
		var consent = E('input', { type: 'checkbox', id: 'usque-consent', 'aria-labelledby': 'usque-agree usque-terms' });
		var confirm = E(
			'button',
			{ type: 'button', class: 'usque-button usque-button-primary', disabled: true },
			_('Confirm account action')
		);
		consent.addEventListener('change', function () {
			confirm.disabled = !consent.checked;
		});
		confirm.addEventListener('click', function (ev) {
			ev.preventDefault();
			if (!consent.checked) return;
			ui.hideModal();
			return self.runAction(self.registerButton, function () {
				return fs.exec('/usr/share/usque/register.sh', replacing ? ['force'] : []).then(function (result) {
					if (!result || result.code !== 0) {
						if (result && /restore_failed|restart_failed/.test(result.stdout || '')) {
							shared.notify(_('Check account and service status before retrying.'), true);
							return;
						}
						var busy = result && (result.stdout || '').trim() === 'busy';
						shared.notify(
							busy
								? shared.message('register_busy')
								: result && result.code === 2
									? _('An account already exists. Refresh the page before replacing it.')
									: _('Registration failed. Your previous account has been kept.'),
							true
						);
						return;
					}
					shared.notify(_('Account saved.'));
				});
			});
		});
		var heading = E('span', { class: 'usque-dialog-title' }, [
			E('img', { src: '/luci-static/usque/logo.svg', width: '24', height: '24', alt: '' }),
			replacing ? _('Replace account') : _('Register a WARP account')
		]);
		ui.showModal(heading, [
			E('div', { class: 'usque-app usque-modal', 'data-theme': shared.hostTheme() }, [
				...(replacing ? [] : [
					E('p', {}, _('This requests a free WARP account from Cloudflare and stores its credentials on this router.'))
				]),
				E('div', { class: 'usque-consent' }, [
					consent,
					E('span', {}, [
						E('label', { for: 'usque-consent', id: 'usque-agree' }, _('I have read and agree to the')),
						' ',
						E(
							'a',
							{
								id: 'usque-terms', href: 'https://www.cloudflare.com/application/terms/',
								target: '_blank',
								rel: 'noopener noreferrer'
							},
							[_('Cloudflare Terms of Service'), shared.icon('external', 14)]
						)
					])
				]),
				E('div', { class: 'usque-modal-actions right' }, [
					E('button', { type: 'button', class: 'usque-button', click: ui.hideModal }, _('Cancel')),
					confirm
				])
			])
		], 'usque-account-dialog');
	},

	render: function (state) {
		var self = this;
		self.state = state;
		self.statusRequest = 0;
		self.busy = false;

		self.registerButton = E(
			'button',
			{
				class: 'usque-button usque-button-link',
				click: function () {
					self.register();
				}
			},
			_('Register account')
		);
		self.restartButton = E(
			'button',
			{
				class: 'usque-button',
				click: function () {
					return self.runAction(this, function () {
						return shared.init('restart').then(function () {
							return shared.waitForService(true);
						});
					});
				}
			},
			[shared.icon('refresh', 16), _('Restart')]
		);
		self.powerButton = E(
			'button',
			{
				class: 'usque-button',
				click: function () {
					var button = this;
					if (!self.state.running)
						return self.runAction(button, function () {
							return shared.init('start').then(function () {
								return shared.waitForService(true);
							});
						});
					ui.showModal(_('Stop Usque?'), [
						E('div', { class: 'usque-app usque-modal', 'data-theme': shared.hostTheme() }, [
							E(
								'p',
								{},
								_(
									'Stopping removes Usque routing and restores the original IPv4 route. The boot setting is unchanged.'
								)
							),
							E('div', { class: 'usque-modal-actions' }, [
								E('button', { class: 'usque-button', click: ui.hideModal }, _('Cancel')),
								E(
									'button',
									{
										class: 'usque-button usque-button-danger',
										click: function () {
											ui.hideModal();
											return self.runAction(button, function () {
												return shared.init('stop').then(function () { return shared.waitForService(false); });
											});
										}
									},
									_('Stop')
								)
							])
						])
					]);
				}
			},
			_('Start')
		);
		self.statusNode = E('section', { class: 'usque-status', 'aria-live': 'polite' }, [
			E('div', { class: 'usque-status-main' }, [
				E('span', { class: 'usque-mark' }, E('img', { src: '/luci-static/usque/logo.svg', width: '32', height: '32', alt: '' })),
				E('div', {}, [E('h3', {}, 'Usque'), E('span', { 'data-status': 'title' }), E('span', { 'data-status': 'detail' })]),
				E('div', { class: 'usque-actions' }, [self.powerButton, self.restartButton])
			]),
			E('dl', { class: 'usque-facts' }, [
				E('div', {}, [E('dt', {}, [shared.icon('user', 16), _('Account')]), E('dd', { class: 'usque-account' }, [E('span', { 'data-status': 'account' }), self.registerButton])]),
				E('div', {}, [E('dt', {}, [shared.icon('route', 16), _('Traffic scope')]), E('dd', { 'data-status': 'scope' })]),
				E('div', {}, [E('dt', {}, [shared.icon('pkg', 16), _('Core version')]), E('dd', { 'data-status': 'version' })])
			]),
			E('div', { class: 'usque-endpoint' }, [shared.icon('route', 16), E('span', { 'data-status': 'bind' }), shared.icon('globe', 16), E('span', { 'data-status': 'endpoint' })])
		]);

		var body = self.statusNode;
		var root = shared.page(self.state.ui_version, body);
		self.drawStatus();
		self.tick = function () {
			if (!self.busy && !document.hidden) return self.refresh();
		};
		shared.poll.add(self.tick, 5);
		return root;
	},

	remove: function () { if (this.tick) shared.poll.remove(this.tick); },
	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
