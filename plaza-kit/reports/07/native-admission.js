// Test-only observer for a native Creator 3.8.8 debug export. Feed the join response
// through run-as and ADB's stdin; neither the APK nor the logs contain credentials.
System.import('cc').then(({ native, director, Director }) => {
    const files = native.fileUtils;
    const ticketFile = files.getWritablePath() + 'plaza07-ticket.json';
    let socket;
    let checked = 0;
    let leaving = false;
    const fail = stage => console.error('PLAZA07_GATE_FAIL ' + stage);
    const poll = () => {
        if (socket || Date.now() - checked < 250) return;
        checked = Date.now();
        if (!files.isFileExist(ticketFile)) return;
        try {
            const ticket = JSON.parse(files.getStringFromFile(ticketFile));
            files.removeFile(ticketFile);
            if (!/^ws:\/\/127\.0\.0\.1:[0-9]+\/plaza\/ws$/.test(ticket.wsUrl) ||
                    typeof ticket.token !== 'string' || ticket.token.length !== 32) {
                return fail('invalid local ticket');
            }
            socket = new WebSocket(ticket.wsUrl);
            socket.onopen = () => {
                socket.send(JSON.stringify({ t: 'hello', v: 1, token: ticket.token }));
                delete ticket.token;
                console.info('PLAZA07_GATE_HELLO v=1');
            };
            socket.onmessage = event => {
                const msg = JSON.parse(event.data);
                if (msg.t === 'kick') return fail('kick');
                if (msg.t === 'welcome') {
                    if (typeof msg.room !== 'string' || !msg.room || !Number.isInteger(msg.slot) ||
                            msg.slot < 0 || msg.slot >= msg.cap || msg.cap !== 20 || msg.hz !== 10 ||
                            !Array.isArray(msg.you) || msg.you.length !== 3 || !Array.isArray(msg.ps)) {
                        return fail('invalid welcome');
                    }
                    console.info('PLAZA07_GATE_WELCOME cap=' + msg.cap + ' hz=' + msg.hz +
                        ' slot=' + msg.slot + ' others=' + msg.ps.length);
                    socket.send(JSON.stringify({ t: 'ping', c: 7 }));
                }
                if (msg.t === 'pong' && msg.c === 7) {
                    console.info('PLAZA07_GATE_PONG c=7');
                    leaving = true;
                    socket.send(JSON.stringify({ t: 'leave' }));
                }
            };
            socket.onclose = () => console.info('PLAZA07_GATE_CLOSED');
            socket.onerror = () => {
                if (!leaving) fail('ws error');
            };
        } catch (_) {
            fail('probe exception');
        }
    };
    console.info('PLAZA07_GATE_READY');
    director.on(Director.EVENT_AFTER_UPDATE, poll);
});
