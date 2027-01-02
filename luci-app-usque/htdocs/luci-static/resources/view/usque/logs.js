'use strict';
'require view';
'require fs';
'require usque.shared as shared';

function parse(line) {
	var m = line.match(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) (info|debug|warn|error) (.*)$/);
	if (!m) return null;
	return { date: m[1], time: m[2], level: m[3], text: m[4] === '[redacted]' ? _('Sensitive content hidden') : m[4] };
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,
	render: function () {
		var list = E('div', { class: 'usque-stream', tabindex: '0', 'aria-label': _('Runtime log') });
		var stamp = E('div', { class: 'usque-muted', role: 'status' });
		var search = E('input', { type: 'search', placeholder: _('Search logs'), 'aria-label': _('Search logs') });
		var auto = E('input', { type: 'checkbox', class: 'usque-switch', role: 'switch', checked: true });
		var refresh = E('button', { type: 'button', class: 'usque-button usque-refresh', 'aria-label': _('Refresh'), title: _('Refresh'), click: update }, [shared.icon('refresh', 16), E('span', {}, _('Refresh'))]);
		var labels = { info: _('Info'), debug: _('Debug'), warn: _('Warning'), error: _('Error') };
		var rows = [], filter = '', failed = false, time = '';
		var buttons = ['', 'debug', 'info', 'warn', 'error'].map(function (level) {
			return E('button', { type: 'button', 'aria-pressed': String(!level), click: function () {
				filter = level;
				buttons.forEach(function (b) { b.setAttribute('aria-pressed', String(b === this)); }, this);
				draw(true);
			} }, labels[level] || _('All'));
		});

		function draw(reset) {
			var q = search.value.toLowerCase().trim();
			var shown = rows.filter(function (r) {
				return (!filter || r.level === filter) &&
					[r.date, r.time, r.level, labels[r.level], r.text].join(' ').toLowerCase().includes(q);
			});
			stamp.textContent = (failed ? _('Unable to read logs') : time) +
				' · ' + shown.length + ' / ' + rows.length + ' · ' + _('Newest first');
			var top = reset ? 0 : list.scrollTop;
			var fragment = document.createDocumentFragment();
			shown.forEach(function (r) {
				var entry = E('div', { class: 'usque-entry ' + r.level }, [E('b'), E('time'), E('span')]);
				entry.children[0].textContent = labels[r.level];
				entry.children[1].title = r.date;
				entry.children[1].textContent = r.time;
				entry.children[2].textContent = r.text;
				fragment.appendChild(entry);
			});
			if (!shown.length && !failed) fragment.appendChild(E('p', {}, rows.length ? _('No matching entries') : _('No runtime logs yet')));
			list.replaceChildren(fragment);
			list.scrollTop = top; paused();
		}

		var previous;
		async function update() {
			if (refresh.disabled) return;
			refresh.disabled = true;
			try {
				var result = await fs.exec('/usr/share/usque/logs.sh');
				if (!result || result.code !== 0) throw new Error();
				if (!failed && previous === result.stdout && rows.length) {
					time = new Date().toTimeString().slice(0, 8) + ' ' + _('refreshed');
					stamp.firstChild.nodeValue = stamp.firstChild.nodeValue.replace(/^\d\d:\d\d:\d\d/, time.slice(0,8));
					return;
				}
				previous = result.stdout;
				rows = (result.stdout || '').split('\n').map(parse).filter(Boolean).reverse();
				time = new Date().toTimeString().slice(0, 8) + ' ' + _('refreshed');
				failed = false;
			} catch (e) { failed = true; }
			finally { refresh.disabled = false; }
			draw(false);
		}
		var topLink = E('button', {type:'button',class:'log-back',hidden:true}, _('Paused · Back to top'));
		topLink.onclick=function(){ list.scrollTop=0; paused(); };
		function paused(){
			topLink.hidden = list.scrollTop <= 0;
			topLink.textContent = auto.checked ? _('Paused · Back to top') : '回顶部';
			if(!topLink.hidden && !topLink.parentNode) stamp.appendChild(topLink);
		}
		list.addEventListener('scroll',paused,{passive:true});
		auto.addEventListener('change',function(){ paused(); if (auto.checked && !list.scrollTop) update(); });
		search.oninput = function () { draw(true); };
		this.tick = function () { if (auto.checked && !document.hidden && !list.scrollTop) return update(); };
		shared.poll.add(this.tick, 10);
		update();
		return shared.page('', E('section', { class: 'usque-card' }, [
			E('div', { class: 'usque-row' }, [E('h3', {}, [shared.icon('log'), _('Runtime log')]),
				E('label', {}, [_('Auto refresh'), auto]), refresh]),
			E('div', { class: 'usque-row' }, [E('div', { class: 'usque-tabs' }, buttons), search]),
			stamp, list, E('div', { class: 'usque-foot' }, [_('Storage location'), E('code', {}, '/tmp/usque.log')])
		]));
	},
	remove: function () { if (this.tick) shared.poll.remove(this.tick); }
});
