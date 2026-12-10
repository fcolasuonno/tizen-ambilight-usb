(function () {
    'use strict';

    var STORAGE_URL_KEY = 'ambilight_vetro_url';
    var STORAGE_AUTO_TOGGLE_KEY = 'ambilight_auto_toggle';
    var COMMON_PORTS = ['9000', '8888', '8080', '3000', '8000', '80'];

    var state = {
        baseUrl: loadUrl(),
        autoToggle: loadAutoToggle(),
        autoToggledOnce: false,
        connected: false,
        serviceRunning: false,
        outputEnabled: false,
        busy: false,
        lastError: '',
        modalOpen: false,
        modalAutoToggle: false,
        focusRow: 0,
        focusCol: 0
    };

    var els = {
        body: document.body,
        servicePill: document.getElementById('servicePill'),
        endpointPill: document.getElementById('endpointPill'),
        stateBadge: document.getElementById('stateBadge'),
        headline: document.getElementById('headline'),
        subline: document.getElementById('subline'),
        toggleBtn: document.getElementById('toggleBtn'),
        refreshBtn: document.getElementById('refreshBtn'),
        serviceBtn: document.getElementById('serviceBtn'),
        settingsBtn: document.getElementById('settingsBtn'),
        exitBtn: document.getElementById('exitBtn'),
        settingsModal: document.getElementById('settingsModal'),
        vetroUrlInput: document.getElementById('vetroUrlInput'),
        autoDetectBtn: document.getElementById('autoDetectBtn'),
        autoToggleBtn: document.getElementById('autoToggleBtn'),
        modalStatus: document.getElementById('modalStatus'),
        saveSettingsBtn: document.getElementById('saveSettingsBtn'),
        cancelSettingsBtn: document.getElementById('cancelSettingsBtn')
    };

    function loadUrl() {
        try {
            var v = localStorage.getItem(STORAGE_URL_KEY) || '';
            if (!v || v === 'http://127.0.0.1:8888') return '';
            return v;
        } catch (e) {
            return '';
        }
    }

    function saveUrl(url) {
        state.baseUrl = url;
        try {
            localStorage.setItem(STORAGE_URL_KEY, url);
        } catch (e) {}
    }

    function loadAutoToggle() {
        try {
            return localStorage.getItem(STORAGE_AUTO_TOGGLE_KEY) === '1';
        } catch (e) {
            return false;
        }
    }

    function saveAutoToggle(val) {
        state.autoToggle = !!val;
        try {
            localStorage.setItem(STORAGE_AUTO_TOGGLE_KEY, val ? '1' : '0');
        } catch (e) {}
    }

    function normalizeBaseUrl(raw) {
        var s = String(raw || '').trim().replace(/\/+$/, '');
        if (!s) return 'http://127.0.0.1:9000';
        if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
        return s;
    }

    function apiUrl(sub) {
        return normalizeBaseUrl(state.baseUrl) + '/plugins/ambilight/api/' + sub;
    }

    function httpJson(method, url, body, timeoutMs, cb) {
        var xhr = new XMLHttpRequest();
        var done = false;
        xhr.open(method, url, true);
        xhr.timeout = timeoutMs || 5000;
        if (body !== null && body !== undefined) {
            xhr.setRequestHeader('Content-Type', 'application/json');
        }
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4 || done) return;
            done = true;
            if (xhr.status >= 200 && xhr.status < 300) {
                try {
                    cb(null, JSON.parse(xhr.responseText || '{}'));
                } catch (e) {
                    cb(new Error('Invalid JSON from Vetro'));
                }
            } else {
                cb(new Error('HTTP ' + (xhr.status || 0)));
            }
        };
        xhr.ontimeout = function () {
            if (done) return;
            done = true;
            cb(new Error('Request timed out'));
        };
        xhr.onerror = function () {
            if (done) return;
            done = true;
            cb(new Error('Connection failed'));
        };
        try {
            xhr.send(body !== null && body !== undefined ? JSON.stringify(body) : null);
        } catch (e) {
            if (!done) {
                done = true;
                cb(e);
            }
        }
    }

    function getCandidateHosts(cb) {
        var hosts = ['127.0.0.1'];
        if (typeof tizen === 'undefined' || !tizen.systeminfo) {
            cb(hosts);
            return;
        }
        var props = ['ETHERNET_NETWORK', 'WIFI_NETWORK'];
        var pending = props.length;
        var done = false;

        function finish() {
            if (done) return;
            done = true;
            cb(hosts);
        }

        var timer = setTimeout(finish, 2000);
        props.forEach(function (prop) {
            try {
                tizen.systeminfo.getPropertyValue(prop, function (v) {
                    var ip = v && v.ipAddress;
                    if (ip && ip !== '0.0.0.0' && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && hosts.indexOf(ip) === -1) {
                        hosts.push(ip);
                    }
                    if (--pending === 0) { clearTimeout(timer); finish(); }
                }, function () {
                    if (--pending === 0) { clearTimeout(timer); finish(); }
                });
            } catch (e) {
                if (--pending === 0) { clearTimeout(timer); finish(); }
            }
        });
    }

    function probePorts(cb) {
        getCandidateHosts(function (hosts) {
            var candidates = [];
            // Try port 9000 across all hosts first (127.0.0.1, then TV LAN IPs), then other ports.
            hosts.forEach(function (h) {
                candidates.push('http://' + h + ':9000');
            });
            COMMON_PORTS.forEach(function (port) {
                if (port === '9000') return;
                hosts.forEach(function (h) {
                    candidates.push(port === '80' ? ('http://' + h) : ('http://' + h + ':' + port));
                });
            });

            var idx = 0;
            var found = false;

            function finish(url) {
                if (found) return;
                found = true;
                cb(url);
            }

            function tryNext() {
                if (found) return;
                if (idx >= candidates.length) {
                    cb(null);
                    return;
                }
                var candidate = candidates[idx++];
                httpJson('GET', candidate + '/plugins/ambilight/api/state', null, 2500, function (err, data) {
                    if (!err && data && typeof data.state === 'string') {
                        finish(candidate);
                    } else {
                        tryNext();
                    }
                });
            }

            tryNext();
        });
    }

    function setBodyState(cls) {
        els.body.className = cls;
    }

    function render() {
        els.endpointPill.textContent = (state.baseUrl || 'http://127.0.0.1:9000').replace(/^https?:\/\//, '');

        if (!state.connected) {
            setBodyState('state-error');
            els.servicePill.textContent = 'Service: unreachable';
            els.servicePill.className = 'pill bad';
            els.stateBadge.textContent = 'OFFLINE';
            els.headline.textContent = 'Cannot reach Vetro';
            els.subline.textContent = (state.lastError ? (state.lastError + ' — ') : '') +
                'Check that Vetro and the Ambilight Shard are running, or adjust the port in Settings.';
            els.toggleBtn.textContent = state.busy ? 'Checking…' : 'Retry Connection';
            els.serviceBtn.textContent = 'Start Service';
            els.serviceBtn.disabled = true;
            return;
        }

        els.serviceBtn.disabled = false;

        if (!state.serviceRunning) {
            setBodyState('state-off');
            els.servicePill.textContent = 'Service: stopped';
            els.servicePill.className = 'pill warn';
            els.stateBadge.textContent = 'STOPPED';
            els.headline.textContent = 'Ambilight service is stopped';
            els.subline.textContent = 'Start the background service to enable Ambilight.';
            els.toggleBtn.textContent = state.busy ? 'Starting…' : 'Start Ambilight';
            els.serviceBtn.textContent = 'Start Service';
            return;
        }

        els.servicePill.textContent = 'Service: running';
        els.servicePill.className = 'pill ok';
        els.serviceBtn.textContent = 'Stop Service';

        if (state.outputEnabled) {
            setBodyState('state-on');
            els.stateBadge.textContent = 'ON';
            els.headline.textContent = 'Ambilight is ON';
            els.subline.textContent = 'Press OK to turn off the LED strip.';
            els.toggleBtn.textContent = state.busy ? 'Turning Off…' : 'Turn Off';
        } else {
            setBodyState('state-off');
            els.stateBadge.textContent = 'OFF';
            els.headline.textContent = 'Ambilight is OFF';
            els.subline.textContent = 'Service is running with LEDs blanked. Press OK to turn on.';
            els.toggleBtn.textContent = state.busy ? 'Turning On…' : 'Turn On';
        }
    }

    function refreshState(onDone) {
        if (!state.baseUrl) {
            setBodyState('state-loading');
            els.headline.textContent = 'Detecting Vetro…';
            els.subline.textContent = 'Probing loopback and TV LAN IP for the Ambilight Shard.';
            probePorts(function (found) {
                saveUrl(found || 'http://127.0.0.1:9000');
                fetchStatus(onDone, false);
            });
            return;
        }
        fetchStatus(onDone, true);
    }

    function fetchStatus(onDone, allowRediscover) {
        httpJson('GET', apiUrl('state'), null, 12000, function (err, st) {
            if (err || !st) {
                if (allowRediscover) {
                    probePorts(function (found) {
                        if (found && found !== state.baseUrl) {
                            saveUrl(found);
                            fetchStatus(onDone, false);
                            return;
                        }
                        state.lastError = err ? (err.message + ' (' + apiUrl('state') + ')') : 'Empty response';
                        state.connected = false;
                        state.serviceRunning = false;
                        render();
                        if (onDone) onDone();
                    });
                    return;
                }
                state.lastError = err ? (err.message + ' (' + apiUrl('state') + ')') : 'Empty response';
                state.connected = false;
                state.serviceRunning = false;
                render();
                if (onDone) onDone();
                return;
            }
            state.lastError = '';
            state.connected = true;
            state.serviceRunning = (st.state === 'running');

            httpJson('GET', apiUrl('config'), null, 12000, function (cfgErr, cfgRes) {
                if (!cfgErr && cfgRes && cfgRes.config) {
                    state.outputEnabled = Number(cfgRes.config.outputEnabled) !== 0;
                }
                render();
                if (state.autoToggle && !state.autoToggledOnce && state.serviceRunning) {
                    state.autoToggledOnce = true;
                    toggleOutput();
                }
                if (onDone) onDone();
            });
        });
    }

    function toggleOutput() {
        if (state.busy) return;
        if (!state.connected) {
            state.busy = true;
            render();
            refreshState(function () {
                state.busy = false;
                render();
            });
            return;
        }
        if (!state.serviceRunning) {
            startServiceAndEnable();
            return;
        }
        var target = state.outputEnabled ? 0 : 1;
        state.busy = true;
        render();
        httpJson('POST', apiUrl('output'), { enabled: target }, 6000, function (err, res) {
            state.busy = false;
            if (!err && res && res.ok) {
                state.outputEnabled = (Number(res.enabled) === 1);
            } else {
                els.subline.textContent = 'Failed to update Ambilight: ' + (err ? err.message : 'unknown error');
            }
            render();
        });
    }

    function startServiceAndEnable() {
        state.busy = true;
        render();
        httpJson('POST', apiUrl('start'), {}, 35000, function (err) {
            if (err) {
                state.busy = false;
                els.subline.textContent = 'Failed to start service: ' + err.message;
                render();
                return;
            }
            httpJson('POST', apiUrl('output'), { enabled: 1 }, 6000, function () {
                state.busy = false;
                refreshState();
            });
        });
    }

    function toggleService() {
        if (state.busy || !state.connected) return;
        var action = state.serviceRunning ? 'stop' : 'start';
        state.busy = true;
        els.subline.textContent = (action === 'start') ? 'Starting Ambilight service…' : 'Stopping Ambilight service safely…';
        render();
        httpJson('POST', apiUrl(action), {}, 45000, function (err) {
            state.busy = false;
            if (err) {
                els.subline.textContent = 'Service ' + action + ' failed: ' + err.message;
            }
            refreshState();
        });
    }

    function exitApp() {
        try {
            if (typeof tizen !== 'undefined' && tizen.application) {
                tizen.application.getCurrentApplication().exit();
                return;
            }
        } catch (e) {}
        window.close();
    }

    function openSettings() {
        state.modalOpen = true;
        state.modalAutoToggle = state.autoToggle;
        els.vetroUrlInput.value = normalizeBaseUrl(state.baseUrl);
        updateAutoToggleLabel();
        els.modalStatus.textContent = '';
        els.settingsModal.classList.remove('hidden');
        setFocus(3, 0);
    }

    function closeSettings() {
        state.modalOpen = false;
        els.settingsModal.classList.add('hidden');
        setFocus(0, 0);
    }

    function updateAutoToggleLabel() {
        els.autoToggleBtn.textContent = 'Auto-toggle on app launch: ' + (state.modalAutoToggle ? 'ON' : 'OFF');
    }

    function getRows() {
        if (state.modalOpen) {
            var presetBtns = Array.prototype.slice.call(
                document.querySelectorAll('#settingsModal [data-group="modal-presets"]')
            );
            return [
                [els.vetroUrlInput],
                presetBtns,
                [els.autoToggleBtn],
                [els.saveSettingsBtn, els.cancelSettingsBtn]
            ];
        }
        return [
            [els.toggleBtn],
            [els.refreshBtn, els.serviceBtn, els.settingsBtn, els.exitBtn]
        ];
    }

    function getEnabledItems(rowItems) {
        var enabled = rowItems.filter(function (el) { return !el.disabled; });
        return enabled.length ? enabled : rowItems;
    }

    function setFocus(row, col) {
        var prev = document.querySelectorAll('.focusable.focused');
        for (var i = 0; i < prev.length; i++) {
            prev[i].classList.remove('focused');
        }
        var rows = getRows();
        if (!rows.length) return;
        row = Math.max(0, Math.min(row, rows.length - 1));
        var items = getEnabledItems(rows[row]);
        col = Math.max(0, Math.min(col, items.length - 1));

        state.focusRow = row;
        state.focusCol = col;
        var target = items[col];
        if (target) {
            target.classList.add('focused');
            target.focus();
        }
    }

    function handleKeyDown(e) {
        var code = e.keyCode || e.which;

        // Back / Return / Exit keys on Samsung Tizen TV and desktop browsers
        if (code === 10009 || code === 27 || code === 10182) {
            e.preventDefault();
            if (state.modalOpen) closeSettings();
            else exitApp();
            return;
        }

        // Let text input handle left/right/backspace when focused
        if (state.modalOpen && document.activeElement === els.vetroUrlInput) {
            if (code === 40) { // Down
                e.preventDefault();
                setFocus(1, 0);
            } else if (code === 13) { // Enter
                e.preventDefault();
                setFocus(3, 0);
            }
            return;
        }

        var rows = getRows();

        if (code === 38) { // Up
            e.preventDefault();
            setFocus(state.focusRow - 1, state.focusCol);
        } else if (code === 40) { // Down
            e.preventDefault();
            setFocus(state.focusRow + 1, state.focusCol);
        } else if (code === 37) { // Left
            e.preventDefault();
            setFocus(state.focusRow, state.focusCol - 1);
        } else if (code === 39) { // Right
            e.preventDefault();
            setFocus(state.focusRow, state.focusCol + 1);
        } else if (code === 13) { // OK / Enter
            e.preventDefault();
            var items = getEnabledItems(rows[state.focusRow] || []);
            var active = items[state.focusCol];
            if (active && typeof active.click === 'function') {
                active.click();
            }
        }
    }

    function bindEvents() {
        els.toggleBtn.addEventListener('click', toggleOutput);
        els.refreshBtn.addEventListener('click', function () {
            if (state.busy) return;
            state.busy = true;
            render();
            refreshState(function () {
                state.busy = false;
                render();
            });
        });
        els.serviceBtn.addEventListener('click', toggleService);
        els.settingsBtn.addEventListener('click', openSettings);
        els.exitBtn.addEventListener('click', exitApp);

        var portChips = document.querySelectorAll('[data-port]');
        for (var i = 0; i < portChips.length; i++) {
            (function (btn) {
                btn.addEventListener('click', function () {
                    var p = btn.getAttribute('data-port');
                    els.vetroUrlInput.value = 'http://127.0.0.1:' + p;
                    els.modalStatus.textContent = 'Selected port ' + p + '. Press Save to apply.';
                });
            })(portChips[i]);
        }

        els.autoDetectBtn.addEventListener('click', function () {
            els.modalStatus.textContent = 'Probing localhost ports…';
            probePorts(function (found) {
                if (found) {
                    els.vetroUrlInput.value = found;
                    els.modalStatus.textContent = 'Found Vetro Ambilight Shard at ' + found;
                } else {
                    els.modalStatus.textContent = 'No Vetro Ambilight Shard responded on common ports.';
                }
            });
        });

        els.autoToggleBtn.addEventListener('click', function () {
            state.modalAutoToggle = !state.modalAutoToggle;
            updateAutoToggleLabel();
        });

        els.saveSettingsBtn.addEventListener('click', function () {
            saveUrl(normalizeBaseUrl(els.vetroUrlInput.value));
            saveAutoToggle(state.modalAutoToggle);
            closeSettings();
            refreshState();
        });

        els.cancelSettingsBtn.addEventListener('click', closeSettings);

        document.addEventListener('keydown', handleKeyDown);
    }

    function registerTizenKeys() {
        try {
            if (typeof tizen !== 'undefined' && tizen.tvinputdevice) {
                tizen.tvinputdevice.registerKey('Exit');
            }
        } catch (e) {}
    }

    registerTizenKeys();
    bindEvents();
    setFocus(0, 0);
    refreshState();
})();
