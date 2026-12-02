const SUPABASE_URL = 'https://bukgcsoifruzxyycbvzi.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_qUPnfXni_qOdCzBA7kaeRA_n7NWLv4b';
const supabaseClient = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
);

const AppState = {
    currentView: 'landing',
    authUserId: '',
    room: null,
    user: {
        nickname: localStorage.getItem('inverse_calendar_nick') || '',
        roomCode: ''
    },
    calendar: {
        year: new Date().getFullYear(),
        month: new Date().getMonth()
    },
    loadedSchedules: [],
    loadedParticipants: [],
    realtimeChannel: null,
    realtimePauseTimer: null,
    realtimeSequence: 0,
    realtimeRefreshTimer: null,
    dataRevision: 0,
    refreshSequence: 0,
    pendingDates: new Set()
};

const Database = {
    async ensureAnonymousSession() {
        const { data: sessionData, error: sessionError } =
            await supabaseClient.auth.getSession();
        if (sessionError) throw sessionError;
        if (sessionData.session?.user) return sessionData.session.user;

        const { data, error } = await supabaseClient.auth.signInAnonymously();
        if (error) throw error;
        return data.user;
    },

    async createRoom(name, nickname) {
        const { data, error } = await supabaseClient
            .rpc('create_calendar_room', {
                p_room_name: name,
                p_nickname: nickname
            })
            .single();
        if (error) throw error;
        return data;
    },

    async joinRoom(code, nickname) {
        const { data, error } = await supabaseClient
            .rpc('join_calendar_room', {
                p_room_code: code.trim().toUpperCase(),
                p_nickname: nickname
            })
            .single();
        if (error) throw error;
        return data;
    },

    async getRoom(code) {
        const { data, error } = await supabaseClient
            .from('rooms')
            .select('room_code, room_name, owner_id, finalized_date, schedule_start_date, schedule_end_date, created_at, last_activity_at')
            .eq('room_code', code)
            .single();
        if (error) throw error;
        return data;
    },

    async getSchedules(roomCode) {
        const { data, error } = await supabaseClient
            .from('schedules')
            .select('id, room_code, user_id, user_name, impossible_date, is_impossible, updated_at')
            .eq('room_code', roomCode)
            .eq('is_impossible', true)
            .order('impossible_date', { ascending: true });
        if (error) throw error;
        return data || [];
    },

    async getParticipants(roomCode) {
        const { data, error } = await supabaseClient
            .from('participants')
            .select('id, room_code, user_id, nickname, joined_at, last_seen_at, is_complete, completed_at')
            .eq('room_code', roomCode)
            .order('joined_at', { ascending: true });
        if (error) throw error;
        return data || [];
    },

    async setSchedule(roomCode, userName, dateStr, isImpossible) {
        const { data: existing, error: selectError } = await supabaseClient
            .from('schedules')
            .select('id')
            .eq('room_code', roomCode)
            .eq('user_id', AppState.authUserId)
            .eq('impossible_date', dateStr)
            .limit(1)
            .maybeSingle();
        if (selectError) throw selectError;

        if (existing) {
            const { data, error } = await supabaseClient
                .from('schedules')
                .update({
                    is_impossible: isImpossible,
                    user_name: userName,
                    updated_at: new Date().toISOString()
                })
                .eq('id', existing.id)
                .select('id, room_code, user_id, user_name, impossible_date, is_impossible, updated_at')
                .single();
            if (error) throw error;
            return data;
        }

        const { data, error } = await supabaseClient
            .from('schedules')
            .insert({
                room_code: roomCode,
                user_id: AppState.authUserId,
                user_name: userName,
                impossible_date: dateStr,
                is_impossible: isImpossible
            })
            .select('id, room_code, user_id, user_name, impossible_date, is_impossible, updated_at')
            .single();
        if (error) throw error;
        return data;
    },

    async renameParticipant(roomCode, nickname) {
        const { error } = await supabaseClient.rpc('rename_my_participant', {
            p_room_code: roomCode,
            p_nickname: nickname
        });
        if (error) throw error;
    },

    async saveRoomSettings(roomCode, finalizedDate, startDate, endDate, roomName = null) {
        const settings = {
            p_room_code: roomCode,
            p_finalized_date: finalizedDate || null,
            p_schedule_start_date: startDate || null,
            p_schedule_end_date: endDate || null
        };
        // Leave untouched titles alone, including another participant's recent rename.
        if (roomName !== null) settings.p_room_name = roomName;
        const { error } = await supabaseClient.rpc('set_calendar_settings', settings);
        if (error) throw error;
    },

    async setScheduleCompletion(roomCode, isComplete) {
        const { error } = await supabaseClient.rpc('set_my_schedule_completion', {
            p_room_code: roomCode,
            p_is_complete: isComplete
        });
        if (error) throw error;
    },

    async clearMySchedules(roomCode) {
        const { error } = await supabaseClient.rpc('clear_my_calendar_schedules', {
            p_room_code: roomCode
        });
        if (error) throw error;
    },

    async leaveRoom(roomCode) {
        const { error } = await supabaseClient.rpc('leave_calendar_room', {
            p_room_code: roomCode
        });
        if (error) throw error;
    }
};

function getErrorMessage(error, fallback) {
    const message = error?.message || '';
    if (message.includes('Anonymous sign-ins are disabled')) {
        return '익명 로그인이 아직 활성화되지 않았습니다.';
    }
    return message || fallback;
}

function showToast(message, icon = 'info') {
    const toast = document.getElementById('toast');
    document.getElementById('toast-message').innerText = message;
    document.getElementById('toast-icon').innerText = icon;
    toast.classList.remove('opacity-0', 'translate-y-24');
    toast.classList.add('opacity-100', 'translate-y-0');
    window.clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => {
        toast.classList.remove('opacity-100', 'translate-y-0');
        toast.classList.add('opacity-0', 'translate-y-24');
    }, 3200);
}

function setButtonLoading(button, loading, text = '') {
    if (!button) return;
    if (loading) {
        button.dataset.originalHtml = button.innerHTML;
        button.disabled = true;
        button.innerHTML = `<span class="material-icons text-sm animate-spin">progress_activity</span>${text}`;
    } else {
        button.disabled = false;
        if (button.dataset.originalHtml) button.innerHTML = button.dataset.originalHtml;
    }
}

function setRealtimeStatus(status) {
    const badge = document.getElementById('realtime-badge');
    const label = document.getElementById('realtime-status');
    const headerBadge = document.getElementById('conn-badge');
    if (!badge || !label) return;
    const states = {
        SUBSCRIBED: ['bg-emerald-500', '실시간 연결됨'],
        CHANNEL_ERROR: ['bg-red-500', '실시간 연결 오류'],
        TIMED_OUT: ['bg-amber-500', '실시간 연결 지연'],
        CLOSED: ['bg-gray-500', '실시간 연결 종료'],
        PAUSED: ['bg-gray-500', '백그라운드에서 일시 중지']
    };
    const [color, text] = states[status] || ['bg-yellow-500', '실시간 연결 중'];
    badge.className = `w-2.5 h-2.5 shrink-0 rounded-full ${color} animate-pulse`;
    if (headerBadge) {
        headerBadge.className = `w-2 h-2 rounded-full ${color} animate-pulse`;
    }
    label.innerText = text;
}

function getParticipant(userId, fallbackName = '') {
    return AppState.loadedParticipants.find((person) => person.user_id === userId) ||
        { user_id: userId, nickname: fallbackName || '이전 참가자' };
}

function storeUserSession(nickname, roomCode) {
    localStorage.setItem('inverse_calendar_nick', nickname);
    AppState.user.nickname = nickname;
    AppState.user.roomCode = roomCode;
    document.getElementById('current-user-display').innerText =
        nickname;
    document.getElementById('user-info').classList.remove('hidden');
}

function updateRoomUrl(roomCode = '') {
    const url = new URL(window.location.href);
    if (roomCode) url.searchParams.set('room', roomCode);
    else url.searchParams.delete('room');
    window.history.replaceState({}, '', url);
}

function switchView(viewName) {
    AppState.currentView = viewName;
    const isLanding = viewName === 'landing';
    document.getElementById('view-landing').classList.toggle('hidden', !isLanding);
    document.getElementById('view-calendar').classList.toggle('hidden', isLanding);
    document.getElementById('user-info').classList.toggle('hidden', isLanding);
    if (isLanding) {
        delete document.getElementById('calendar-grid').dataset.renderKey;
        delete document.getElementById('finalized-date-display').dataset.roomCode;
    }
}

function openModal(id) {
    document.getElementById(id)?.classList.remove('hidden');
    document.body.classList.add('overflow-hidden');
}

function closeModal(id) {
    document.getElementById(id)?.classList.add('hidden');
    if (!document.querySelector('.app-modal:not(.hidden)')) {
        document.body.classList.remove('overflow-hidden');
    }
}

async function fetchAndRenderAll(options = {}) {
    if (!AppState.user.roomCode) return false;
    const roomCode = AppState.user.roomCode;
    const sequence = ++AppState.refreshSequence;
    const revision = AppState.dataRevision;
    try {
        const [room, schedules, participants] = await Promise.all([
            Database.getRoom(roomCode),
            Database.getSchedules(roomCode),
            Database.getParticipants(roomCode)
        ]);
        if (roomCode !== AppState.user.roomCode || AppState.currentView !== 'calendar') return false;
        if (sequence !== AppState.refreshSequence) return true;
        // A slow snapshot must never replace a newer event or optimistic selection.
        if (revision !== AppState.dataRevision) {
            scheduleCoalescedRefresh();
            return true;
        }
        AppState.room = room;
        AppState.loadedSchedules = [
            ...schedules.filter((schedule) => !AppState.pendingDates.has(schedule.impossible_date) ||
                schedule.user_id !== AppState.authUserId),
            ...AppState.loadedSchedules.filter((schedule) => AppState.pendingDates.has(schedule.impossible_date) &&
                schedule.user_id === AppState.authUserId)
        ];
        AppState.loadedParticipants = participants;
        renderAll();
        return true;
    } catch (error) {
        if (roomCode !== AppState.user.roomCode || sequence !== AppState.refreshSequence) return false;
        console.error('방 데이터 조회 실패:', error);
        if (!options.silent) {
            showToast(getErrorMessage(error, '일정을 불러오지 못했습니다.'), 'error');
        }
        return false;
    }
}

function upsertSchedule(row) {
    AppState.dataRevision += 1;
    AppState.loadedSchedules = AppState.loadedSchedules.filter((schedule) =>
        schedule.id !== row.id &&
        !(
            schedule.user_id === row.user_id &&
            schedule.impossible_date === row.impossible_date
        )
    );
    if (row.is_impossible) AppState.loadedSchedules.push(row);
}

function markMyCompletionDirty() {
    const me = AppState.loadedParticipants.find(
        (person) => person.user_id === AppState.authUserId
    );
    if (!me?.is_complete) return;
    me.is_complete = false;
    me.completed_at = null;
}

function handleScheduleChange(payload) {
    const row = payload.new && Object.keys(payload.new).length
        ? payload.new
        : payload.old;
    if (!row) return;
    AppState.dataRevision += 1;
    if (payload.eventType === 'DELETE' || row.is_impossible === false) {
        AppState.loadedSchedules = AppState.loadedSchedules.filter((schedule) =>
            schedule.id !== row.id
        );
    } else {
        upsertSchedule(row);
    }
    renderCalendar();
    renderParticipants();
    renderBestDates();
}

function handleParticipantChange(payload) {
    const row = payload.new && Object.keys(payload.new).length
        ? payload.new
        : payload.old;
    if (!row) return;
    AppState.dataRevision += 1;
    if (row.user_id === AppState.authUserId && payload.eventType === 'DELETE') {
        showToast('방에서 나갔습니다.', 'logout');
        resetToLanding();
        return;
    }
    AppState.loadedParticipants = AppState.loadedParticipants.filter((person) =>
        person.user_id !== row.user_id
    );
    if (payload.eventType !== 'DELETE') AppState.loadedParticipants.push(row);
    if (row.user_id === AppState.authUserId && payload.eventType !== 'DELETE') {
        AppState.user.nickname = row.nickname;
        localStorage.setItem('inverse_calendar_nick', row.nickname);
    }
    renderParticipants();
    renderCalendar();
}

function scheduleCoalescedRefresh() {
    const roomCode = AppState.user.roomCode;
    window.clearTimeout(AppState.realtimeRefreshTimer);
    AppState.realtimeRefreshTimer = window.setTimeout(() => {
        AppState.realtimeRefreshTimer = null;
        if (roomCode === AppState.user.roomCode && AppState.currentView === 'calendar' && !document.hidden) {
            fetchAndRenderAll({ silent: true });
        }
    }, 350);
}

function clearRealtimePauseTimer() {
    window.clearTimeout(AppState.realtimePauseTimer);
    AppState.realtimePauseTimer = null;
}

async function stopRealtime(status = 'CLOSED') {
    clearRealtimePauseTimer();
    window.clearTimeout(AppState.realtimeRefreshTimer);
    AppState.realtimeRefreshTimer = null;
    AppState.refreshSequence += 1;
    AppState.realtimeSequence += 1;
    const channel = AppState.realtimeChannel;
    AppState.realtimeChannel = null;
    if (channel) await supabaseClient.removeChannel(channel);
    if (status) setRealtimeStatus(status);
}

async function subscribeToRoom() {
    if (!AppState.user.roomCode ||
        AppState.currentView !== 'calendar' ||
        document.hidden) return;

    clearRealtimePauseTimer();
    const sequence = ++AppState.realtimeSequence;
    const roomCode = AppState.user.roomCode;
    const previousChannel = AppState.realtimeChannel;
    AppState.realtimeChannel = null;
    if (previousChannel) await supabaseClient.removeChannel(previousChannel);
    if (sequence !== AppState.realtimeSequence || document.hidden) return;

    const channel = supabaseClient.channel(`shared-calendar-${roomCode}`);
    const isCurrentChannel = () => AppState.realtimeChannel === channel &&
        sequence === AppState.realtimeSequence && roomCode === AppState.user.roomCode;
    channel
        .on('postgres_changes', {
            event: '*',
            schema: 'public',
            table: 'schedules',
            filter: `room_code=eq.${roomCode}`
        }, (payload) => { if (isCurrentChannel()) handleScheduleChange(payload); })
        .on('postgres_changes', {
            event: '*',
            schema: 'public',
            table: 'participants',
            filter: `room_code=eq.${roomCode}`
        }, (payload) => { if (isCurrentChannel()) handleParticipantChange(payload); })
        .on('postgres_changes', {
            event: '*',
            schema: 'public',
            table: 'rooms',
            filter: `room_code=eq.${roomCode}`
        }, (payload) => {
            if (!isCurrentChannel()) return;
            AppState.dataRevision += 1;
            if (payload.eventType === 'DELETE') {
                showToast('이 방이 삭제되었습니다.', 'delete');
                resetToLanding();
                return;
            }
            if (payload.new) {
                AppState.room = payload.new;
                renderRoomHeader();
                renderCalendar();
                renderFinalizedDate();
                renderBestDates();
            } else {
                scheduleCoalescedRefresh();
            }
        });
    AppState.realtimeChannel = channel;
    channel.subscribe((status, error) => {
        if (!isCurrentChannel()) return;
        setRealtimeStatus(status);
        if (status === 'SUBSCRIBED') {
            // Subscription/reconnection does not replay changes missed during the gap.
            fetchAndRenderAll({ silent: true });
        } else if (error) {
            console.error('실시간 구독 오류:', error);
        }
    });
}

function scheduleRealtimePause() {
    clearRealtimePauseTimer();
    AppState.realtimePauseTimer = window.setTimeout(() => {
        if (document.hidden && AppState.realtimeChannel) {
            stopRealtime('PAUSED').catch(console.error);
        }
    }, 60000);
}

async function resumeRealtime() {
    clearRealtimePauseTimer();
    if (document.hidden || !AppState.user.roomCode ||
        AppState.currentView !== 'calendar') return;
    await fetchAndRenderAll({ silent: true });
    if (!AppState.realtimeChannel) await subscribeToRoom();
}

async function enterRoom(room, nickname) {
    AppState.room = room;
    storeUserSession(nickname, room.room_code);
    updateRoomUrl(room.room_code);
    switchView('calendar');
    await fetchAndRenderAll();
    await subscribeToRoom();
}

async function resetToLanding() {
    await stopRealtime(null);
    AppState.room = null;
    AppState.user.roomCode = '';
    AppState.loadedSchedules = [];
    AppState.loadedParticipants = [];
    updateRoomUrl('');
    switchView('landing');
}

function renderAll() {
    renderRoomHeader();
    renderCalendar();
    renderParticipants();
    renderBestDates();
    renderFinalizedDate();
}

function renderRoomHeader() {
    if (!AppState.room) return;
    document.getElementById('calendar-room-title').innerText = AppState.room.room_name;
    document.getElementById('calendar-room-code').innerText = AppState.room.room_code;
    document.getElementById('current-user-display').innerText =
        AppState.user.nickname;
}

function getYearMonthString(year, month) {
    return `${year}. ${String(month + 1).padStart(2, '0')}`;
}

function makeDateString(year, month, day) {
    return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isDateInRange(dateString) {
    const startDate = AppState.room?.schedule_start_date;
    const endDate = AppState.room?.schedule_end_date;
    if (!startDate || !endDate) return true;
    return dateString >= startDate && dateString <= endDate;
}

function moveCalendarToDate(dateString) {
    if (!dateString) return;
    const [year, month] = dateString.split('-').map(Number);
    AppState.calendar.year = year;
    AppState.calendar.month = month - 1;
}

function getBusyPeople(dateString) {
    const seen = new Set();
    return AppState.loadedSchedules
        .filter((schedule) => schedule.impossible_date === dateString)
        .map((schedule) => getParticipant(schedule.user_id, schedule.user_name))
        .filter((person) => {
            const key = person.user_id || `legacy:${person.nickname}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
}

function openDateDetail(dateString) {
    const people = getBusyPeople(dateString);
    document.getElementById('date-detail-title').innerText =
        `${dateString} 불가능한 사람`;
    const list = document.getElementById('date-detail-list');
    list.innerHTML = '';
    if (!people.length) {
        const empty = document.createElement('p');
        empty.className = 'text-sm text-emerald-400';
        empty.innerText = '모두 가능한 날입니다.';
        list.appendChild(empty);
    } else {
        people.forEach((person) => {
            const row = document.createElement('div');
            row.className = 'flex items-center gap-2 rounded-xl bg-gray-900 px-3 py-2';
            const icon = document.createElement('span');
            icon.className = 'material-icons text-red-400 text-base';
            icon.innerText = 'person_off';
            const name = document.createElement('span');
            name.className = 'text-sm text-gray-200';
            name.innerText = person.nickname;
            row.append(icon, name);
            list.appendChild(row);
        });
    }
    openModal('modal-date-detail');
}

async function toggleDate(dateString) {
    if (AppState.pendingDates.has(dateString)) return;
    AppState.pendingDates.add(dateString);
    AppState.dataRevision += 1;
    const existing = AppState.loadedSchedules.find((schedule) =>
        schedule.user_id === AppState.authUserId &&
        schedule.impossible_date === dateString
    );
    const nextValue = !existing;
    markMyCompletionDirty();
    if (existing) {
        AppState.loadedSchedules = AppState.loadedSchedules.filter((schedule) =>
            schedule !== existing
        );
    } else {
        AppState.loadedSchedules.push({
            id: `optimistic-${dateString}`,
            room_code: AppState.user.roomCode,
            user_id: AppState.authUserId,
            user_name: AppState.user.nickname,
            impossible_date: dateString,
            is_impossible: true
        });
    }
    renderCalendar();
    renderParticipants();
    renderBestDates();

    try {
        const saved = await Database.setSchedule(
            AppState.user.roomCode,
            AppState.user.nickname,
            dateString,
            nextValue
        );
        upsertSchedule(saved);
        renderCalendar();
        renderParticipants();
        renderBestDates();
    } catch (error) {
        console.error('일정 변경 실패:', error);
        showToast(getErrorMessage(error, '일정 변경에 실패했습니다.'), 'error');
        AppState.pendingDates.delete(dateString);
        await fetchAndRenderAll({ silent: true });
    } finally {
        AppState.pendingDates.delete(dateString);
    }
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function playCalendarMotion(element, keyframes, duration = 240) {
    if (!element?.animate || reducedMotion.matches || document.hidden) return;
    element.getAnimations().filter((animation) => animation.id === 'calendar-feedback')
        .forEach((animation) => animation.cancel());
    const animation = element.animate(keyframes, {
        duration, easing: 'cubic-bezier(.2, .8, .2, 1)'
    });
    animation.id = 'calendar-feedback';
}

reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) {
        document.getAnimations().filter((animation) => animation.id === 'calendar-feedback')
            .forEach((animation) => animation.cancel());
    }
});

function animateFinalizedDate() {
    const cell = document.querySelector(
        `#calendar-grid [data-date="${AppState.room?.finalized_date}"]`
    );
    if (cell && !cell.disabled) {
        playCalendarMotion(cell, [
            { transform: 'scale(.97)' },
            { transform: 'scale(1.035)', offset: .45 },
            { transform: 'scale(1)' }
        ], 420);
        playCalendarMotion(cell.querySelector('.final-badge'), [
            { opacity: 0, transform: 'translateY(4px)' },
            { opacity: 1, transform: 'translateY(0)' }
        ], 320);
    }
    playCalendarMotion(document.querySelector('.finalized-section'), [
        { opacity: .65, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'translateY(0)' }
    ], 360);
}

function renderCalendar() {
    const grid = document.getElementById('calendar-grid');
    if (!grid) return;
    const { year, month } = AppState.calendar;
    const renderKey = `${AppState.user.roomCode}:${year}-${month}`;
    const previousCells = new Map(grid.dataset.renderKey === renderKey
        ? [...grid.querySelectorAll('[data-date]')].map((cell) => [cell.dataset.date, cell])
        : []);
    const focusedDate = grid.contains(document.activeElement)
        ? document.activeElement.dataset.date : null;
    const content = document.createDocumentFragment();
    const changedCells = [];
    const startDayOfWeek = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();

    for (let i = 0; i < startDayOfWeek; i += 1) {
        const emptyCell = document.createElement('div');
        emptyCell.className = 'calendar-padding';
        emptyCell.setAttribute('aria-hidden', 'true');
        content.appendChild(emptyCell);
    }

    const todayString = makeDateString(
        new Date().getFullYear(),
        new Date().getMonth(),
        new Date().getDate()
    );

    for (let day = 1; day <= totalDays; day += 1) {
        const dateString = makeDateString(year, month, day);
        const isInRange = isDateInRange(dateString);
        const people = getBusyPeople(dateString);
        const isMine = AppState.loadedSchedules.some((schedule) =>
            schedule.user_id === AppState.authUserId &&
            schedule.impossible_date === dateString
        );
        const isFinalized = AppState.room?.finalized_date === dateString;
        const isToday = dateString === todayString;
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.dataset.date = dateString;
        cell.className = 'calendar-day group';
        cell.setAttribute('aria-pressed', String(isMine && isInRange));

        if (!isInRange) {
            cell.className += ' is-outside';
            cell.disabled = true;
        } else if (people.length === 0) {
            cell.className += ' is-available';
        } else if (people.length === 1) {
            cell.className += ' is-busy';
        } else {
            cell.className += ' is-crowded';
        }
        if (isToday) cell.className += ' is-today';
        if (isFinalized && isInRange) cell.className += ' is-finalized';

        const dayNumber = document.createElement('span');
        dayNumber.className = 'day-number';
        dayNumber.innerText = day;

        const statusTag = document.createElement('span');
        statusTag.className = 'day-status';
        statusTag.innerText = !isInRange ? '범위 밖' : people.length ? `${people.length}명 불가` : '가능';
        cell.append(dayNumber, statusTag);

        if (isFinalized && isInRange) {
            const finalBadge = document.createElement('span');
            finalBadge.className = 'final-badge';
            finalBadge.innerText = '약속';
            cell.appendChild(finalBadge);
        }

        if (isMine && isInRange) {
            const mineIndicator = document.createElement('span');
            mineIndicator.className = 'mine-indicator';
            mineIndicator.innerHTML = '<span class="material-icons" aria-hidden="true">check</span>';
            mineIndicator.title = '내가 불가능한 날로 선택';
            cell.appendChild(mineIndicator);
        }

        if (people.length && isInRange) {
            const tooltip = document.createElement('span');
            const columnIndex = (startDayOfWeek + day - 1) % 7;
            const horizontalPosition = columnIndex === 0 ? 'left-0' :
                columnIndex === 6 ? 'right-0' : 'left-1/2 -translate-x-1/2';
            tooltip.className = `date-tooltip pointer-events-none absolute top-full z-50 mt-2 hidden w-max max-w-[16rem] whitespace-normal rounded-lg border px-3 py-2 leading-relaxed md:group-hover:block group-focus-visible:block ${horizontalPosition}`;
            tooltip.innerText = `불가능: ${people.map((person) => person.nickname).join(', ')}`;
            cell.appendChild(tooltip);
        }

        if (isInRange) {
            let longPressed = false;
            let longPressTimer = null;
            cell.addEventListener('pointerdown', () => {
                longPressed = false;
                longPressTimer = window.setTimeout(() => {
                    longPressed = true;
                    openDateDetail(dateString);
                }, 550);
            });
            ['pointerup', 'pointercancel', 'pointerleave'].forEach((eventName) => {
                cell.addEventListener(eventName, () => window.clearTimeout(longPressTimer));
            });
            cell.addEventListener('contextmenu', (event) => {
                event.preventDefault();
                openDateDetail(dateString);
            });
            cell.addEventListener('click', (event) => {
                if (longPressed) {
                    event.preventDefault();
                    longPressed = false;
                    return;
                }
                toggleDate(dateString);
            });
        }
        cell.setAttribute(
            'aria-label',
            !isInRange
                ? `${day}일, 조율 범위 밖`
                : `${day}일, ${isFinalized ? '약속 확정, ' : ''}${people.length ? `${people.length}명 불가능` : '모두 가능'}. 길게 누르면 명단 보기`
        );
        const previous = previousCells.get(dateString);
        // Reuse unchanged dates so database acknowledgements don't cut off feedback.
        if (previous?.isEqualNode(cell)) {
            content.appendChild(previous);
        } else {
            content.appendChild(cell);
            if (previous && !previous.disabled && !cell.disabled && (
                previous.getAttribute('aria-pressed') !== cell.getAttribute('aria-pressed') ||
                previous.querySelector('.day-status').textContent !== statusTag.textContent
            )) changedCells.push(cell);
        }
    }
    const trailingDays = (7 - (startDayOfWeek + totalDays) % 7) % 7;
    for (let i = 0; i < trailingDays; i += 1) {
        const padding = document.createElement('div');
        padding.className = 'calendar-padding';
        padding.setAttribute('aria-hidden', 'true');
        content.appendChild(padding);
    }
    grid.replaceChildren(content);
    grid.dataset.renderKey = renderKey;
    if (focusedDate) {
        grid.querySelector(`[data-date="${focusedDate}"]:not(:disabled)`)
            ?.focus({ preventScroll: true });
    }
    changedCells.forEach((cell) => {
        playCalendarMotion(cell, [{ transform: 'scale(.96)' }, { transform: 'scale(1)' }]);
        playCalendarMotion(cell.querySelector('.day-status'), [{ opacity: .3 }, { opacity: 1 }]);
        if (previousCells.get(cell.dataset.date).getAttribute('aria-pressed') !== 'true') {
            playCalendarMotion(cell.querySelector('.mine-indicator'), [
                { opacity: 0, transform: 'scale(.45)' },
                { opacity: 1, transform: 'scale(1)' }
            ]);
        }
    });
    document.getElementById('calendar-year-month').innerText =
        getYearMonthString(year, month);
    const start = AppState.room?.schedule_start_date;
    const end = AppState.room?.schedule_end_date;
    document.getElementById('calendar-range-summary').innerText = start || end
        ? `조율 기간 ${start || '시작 제한 없음'} ~ ${end || '종료 제한 없음'}`
        : '날짜에 마우스를 올리면 불가능한 사람을 볼 수 있어요';
}

function renderParticipants() {
    const list = document.getElementById('participants-list');
    if (!list) return;
    list.innerHTML = '';
    const participants = [...AppState.loadedParticipants].sort((a, b) => {
        if (a.user_id === AppState.authUserId) return -1;
        if (b.user_id === AppState.authUserId) return 1;
        return new Date(a.joined_at) - new Date(b.joined_at);
    });
    participants.forEach((person) => {
        const isMe = person.user_id === AppState.authUserId;
        const unavailableDays = new Set(
            AppState.loadedSchedules
                .filter((schedule) => schedule.user_id === person.user_id)
                .map((schedule) => schedule.impossible_date)
        ).size;
        const row = document.createElement('div');
        row.className = 'participant-row';
        const label = document.createElement('span');
        label.className = `participant-name${isMe ? ' is-me' : ''}`;
        label.title = person.nickname;
        label.innerText = `${person.nickname}${isMe ? ' (나)' : ''}`;
        const badges = document.createElement('div');
        badges.className = 'participant-badges';
        const completionBadge = document.createElement('span');
        completionBadge.className = `completion-badge${person.is_complete ? ' is-complete' : ''}`;
        completionBadge.innerHTML = person.is_complete
            ? '<span class="material-icons text-[11px]">check</span>완료'
            : '입력 중';
        const badge = document.createElement('span');
        badge.className = 'unavailable-count';
        badge.innerText = `안됨 ${unavailableDays}일`;
        badges.append(completionBadge, badge);
        row.append(label, badges);
        list.appendChild(row);
    });
    const completedCount = participants.filter((person) => person.is_complete).length;
    document.getElementById('participant-count').innerText =
        `${participants.length}/50`;
    document.getElementById('completion-count').innerText =
        `${completedCount}/${participants.length}명 완료`;

    const me = participants.find((person) => person.user_id === AppState.authUserId);
    const completionButton = document.getElementById('btn-toggle-complete');
    if (me?.is_complete) {
        completionButton.className = 'mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-800/70 bg-emerald-950/50 py-2.5 text-xs font-bold text-emerald-400 transition hover:bg-emerald-950/80';
        completionButton.innerHTML = '<span class="material-icons text-sm">check_circle</span>입력 완료됨 · 다시 수정';
        completionButton.setAttribute('aria-pressed', 'true');
    } else {
        completionButton.className = 'mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-500';
        completionButton.innerHTML = '<span class="material-icons text-sm">task_alt</span>일정 입력 완료';
        completionButton.setAttribute('aria-pressed', 'false');
    }

    const myScheduleCount = new Set(
        AppState.loadedSchedules
            .filter((schedule) => schedule.user_id === AppState.authUserId)
            .map((schedule) => schedule.impossible_date)
    ).size;
    const clearButton = document.getElementById('btn-clear-my-schedule');
    clearButton.disabled = myScheduleCount === 0;
    clearButton.classList.toggle('opacity-40', myScheduleCount === 0);
    clearButton.classList.toggle('cursor-not-allowed', myScheduleCount === 0);
    document.getElementById('my-schedule-count').innerText =
        myScheduleCount ? `선택한 ${myScheduleCount}일 모두 지우기` : '지울 일정 없음';
}

function renderBestDates() {
    const container = document.getElementById('best-dates-list');
    if (!container) return;
    container.innerHTML = '';
    const { year, month } = AppState.calendar;
    const totalDays = new Date(year, month + 1, 0).getDate();
    const today = makeDateString(
        new Date().getFullYear(),
        new Date().getMonth(),
        new Date().getDate()
    );
    const ranked = [];
    for (let day = 1; day <= totalDays; day += 1) {
        const date = makeDateString(year, month, day);
        if (date < today || !isDateInRange(date)) continue;
        ranked.push({ date, count: getBusyPeople(date).length });
    }
    ranked.sort((a, b) => a.count - b.count || a.date.localeCompare(b.date));
    ranked.slice(0, 3).forEach((item, index) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'best-date';
        const date = document.createElement('span');
        date.className = 'best-date-label';
        date.innerText = `${index + 1}. ${item.date.slice(5).replace('-', '/')} (${['일','월','화','수','목','금','토'][new Date(`${item.date}T12:00:00`).getDay()]})`;
        const count = document.createElement('span');
        count.className = `best-date-status${item.count ? ' is-busy' : ''}`;
        count.innerText = item.count ? `불가 ${item.count}명` : '모두 가능';
        row.append(date, count);
        row.addEventListener('click', () => openDateDetail(item.date));
        container.appendChild(row);
    });
    if (!ranked.length) {
        container.innerHTML = '<p class="text-xs text-gray-500">다음 달로 이동해 추천 날짜를 확인하세요.</p>';
    }
}

function renderFinalizedDate() {
    const label = document.getElementById('finalized-date-display');
    if (!label) return;
    const roomCode = AppState.user.roomCode;
    const finalizedDate = AppState.room?.finalized_date || '';
    const sameRoom = label.dataset.roomCode === roomCode;
    if (sameRoom && label.dataset.finalizedDate === finalizedDate) return;
    label.dataset.roomCode = roomCode;
    label.dataset.finalizedDate = finalizedDate;
    if (AppState.room?.finalized_date) {
        const isoDate = AppState.room.finalized_date;
        const date = new Date(`${isoDate}T12:00:00`);
        const year = document.createElement('span');
        year.className = 'finalized-year';
        year.innerText = `${date.getFullYear()}년`;
        const day = document.createElement('time');
        day.dateTime = isoDate;
        day.innerText = `${date.getMonth() + 1}월 ${date.getDate()}일`;
        const weekday = document.createElement('span');
        weekday.className = 'finalized-weekday';
        weekday.innerText = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'][date.getDay()];
        label.replaceChildren(year, day, weekday);
        label.className = '';
    } else {
        label.innerText = '아직 확정되지 않았어요';
        label.className = 'is-empty';
    }
    if (sameRoom && finalizedDate &&
        document.getElementById('modal-room-settings').classList.contains('hidden')) {
        animateFinalizedDate();
    }
}

function openRoomSettings() {
    const nameInput = document.getElementById('input-settings-room-name');
    nameInput.value = AppState.room.room_name;
    nameInput.dataset.originalName = AppState.room.room_name;
    document.getElementById('input-settings-final-date').value =
        AppState.room.finalized_date || '';
    document.getElementById('input-settings-start-date').value =
        AppState.room.schedule_start_date || '';
    document.getElementById('input-settings-end-date').value =
        AppState.room.schedule_end_date || '';
    openModal('modal-room-settings');
}

async function joinFromForm(options = {}) {
    const nickname = document.getElementById('input-nickname').value.trim();
    const roomCode = document.getElementById('input-room-code').value.trim().toUpperCase();
    const button = document.getElementById('btn-submit-join');
    if (!nickname) {
        if (!options.quiet) showToast('닉네임을 먼저 입력해 주세요.', 'warning');
        return;
    }
    if (roomCode.length !== 6) {
        if (!options.quiet) showToast('유효한 6자리 초대 코드를 입력해 주세요.', 'warning');
        return;
    }
    setButtonLoading(button, true, '입장 중');
    try {
        const room = await Database.joinRoom(roomCode, nickname);
        await enterRoom(room, nickname);
        if (!options.quiet) showToast(`'${room.room_name}' 방에 참가했습니다!`, 'check_circle');
    } catch (error) {
        console.error('방 입장 실패:', error);
        showToast(getErrorMessage(error, '방 정보를 확인하지 못했습니다.'), 'error');
    } finally {
        setButtonLoading(button, false);
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    const savedNick = localStorage.getItem('inverse_calendar_nick');
    if (savedNick) document.getElementById('input-nickname').value = savedNick;
    const invitedRoomCode = new URL(window.location.href).searchParams.get('room');
    if (invitedRoomCode) {
        document.getElementById('input-room-code').value =
            invitedRoomCode.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '').slice(0, 6);
    }

    try {
        const user = await Database.ensureAnonymousSession();
        AppState.authUserId = user.id;
        document.getElementById('auth-loading').classList.add('hidden');
        if (invitedRoomCode && savedNick) await joinFromForm({ quiet: true });
    } catch (error) {
        console.error('익명 로그인 실패:', error);
        document.getElementById('auth-loading').innerText =
            getErrorMessage(error, '서비스 연결에 실패했습니다.');
        showToast(getErrorMessage(error, '서비스 연결에 실패했습니다.'), 'error');
    }

    document.getElementById('tab-join').addEventListener('click', (event) => {
        document.getElementById('form-join').classList.remove('hidden');
        document.getElementById('form-create').classList.add('hidden');
        event.currentTarget.className = 'py-2.5 text-sm font-semibold rounded-lg bg-gray-800 text-white shadow-sm transition';
        document.getElementById('tab-create').className = 'py-2.5 text-sm font-semibold rounded-lg text-gray-400 hover:text-white transition';
    });
    document.getElementById('tab-create').addEventListener('click', (event) => {
        document.getElementById('form-create').classList.remove('hidden');
        document.getElementById('form-join').classList.add('hidden');
        event.currentTarget.className = 'py-2.5 text-sm font-semibold rounded-lg bg-gray-800 text-white shadow-sm transition';
        document.getElementById('tab-join').className = 'py-2.5 text-sm font-semibold rounded-lg text-gray-400 hover:text-white transition';
    });
    document.getElementById('input-room-code').addEventListener('input', (event) => {
        event.target.value = event.target.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '');
    });
    document.getElementById('btn-submit-join').addEventListener('click', () => joinFromForm());
    document.getElementById('input-room-code').addEventListener('keydown', (event) => {
        if (event.key === 'Enter') joinFromForm();
    });

    document.getElementById('btn-submit-create').addEventListener('click', async () => {
        const nickname = document.getElementById('input-nickname').value.trim();
        const roomName = document.getElementById('input-room-name').value.trim();
        const button = document.getElementById('btn-submit-create');
        if (!nickname) return showToast('닉네임을 먼저 입력해 주세요.', 'warning');
        if (!roomName) return showToast('모임 이름을 적어주세요.', 'warning');
        setButtonLoading(button, true, '생성 중');
        try {
            const room = await Database.createRoom(roomName, nickname);
            await enterRoom(room, nickname);
            showToast(`초대 코드 ${room.room_code} 방을 개설했습니다!`, 'check_circle');
        } catch (error) {
            console.error('방 생성 실패:', error);
            showToast(getErrorMessage(error, '방 생성에 실패했습니다.'), 'error');
        } finally {
            setButtonLoading(button, false);
        }
    });

    document.getElementById('copy-code-container').addEventListener('click', async () => {
        const inviteUrl = new URL(window.location.origin);
        inviteUrl.searchParams.set('room', AppState.user.roomCode);
        try {
            await navigator.clipboard.writeText(inviteUrl.toString());
            showToast('초대 링크가 복사되었습니다!', 'link');
        } catch {
            showToast(`초대 코드: ${AppState.user.roomCode}`, 'info');
        }
    });
    document.getElementById('btn-share-room').addEventListener('click', async () => {
        const inviteUrl = new URL(window.location.origin);
        inviteUrl.searchParams.set('room', AppState.user.roomCode);
        const shareData = { title: AppState.room.room_name, text: '공유 캘린더에 참여해 주세요.', url: inviteUrl.toString() };
        try {
            if (navigator.share) await navigator.share(shareData);
            else {
                await navigator.clipboard.writeText(inviteUrl.toString());
                showToast('초대 링크가 복사되었습니다!', 'link');
            }
        } catch (error) {
            if (error.name !== 'AbortError') showToast('공유하지 못했습니다.', 'error');
        }
    });

    document.getElementById('btn-prev-month').addEventListener('click', () => {
        if (AppState.calendar.month === 0) {
            AppState.calendar.month = 11;
            AppState.calendar.year -= 1;
        } else AppState.calendar.month -= 1;
        renderCalendar();
        renderBestDates();
    });
    document.getElementById('btn-next-month').addEventListener('click', () => {
        if (AppState.calendar.month === 11) {
            AppState.calendar.month = 0;
            AppState.calendar.year += 1;
        } else AppState.calendar.month += 1;
        renderCalendar();
        renderBestDates();
    });
    document.getElementById('btn-refresh-calendar').addEventListener('click', async () => {
        const success = await fetchAndRenderAll();
        if (!document.hidden && !AppState.realtimeChannel) await subscribeToRoom();
        if (success) showToast('일정을 새로고침했습니다.', 'refresh');
    });
    document.getElementById('btn-toggle-complete').addEventListener('click', async () => {
        const button = document.getElementById('btn-toggle-complete');
        const me = AppState.loadedParticipants.find(
            (person) => person.user_id === AppState.authUserId
        );
        const nextValue = !me?.is_complete;
        setButtonLoading(button, true, nextValue ? '완료 처리 중' : '수정 상태로 변경 중');
        try {
            await Database.setScheduleCompletion(AppState.user.roomCode, nextValue);
            await fetchAndRenderAll({ silent: true });
            showToast(
                nextValue ? '일정 입력을 완료했습니다.' : '다시 수정할 수 있어요.',
                nextValue ? 'task_alt' : 'edit_calendar'
            );
        } catch (error) {
            showToast(getErrorMessage(error, '완료 상태 변경에 실패했습니다.'), 'error');
        } finally {
            setButtonLoading(button, false);
            renderParticipants();
        }
    });
    document.getElementById('btn-clear-my-schedule').addEventListener('click', async () => {
        const myScheduleCount = new Set(
            AppState.loadedSchedules
                .filter((schedule) => schedule.user_id === AppState.authUserId)
                .map((schedule) => schedule.impossible_date)
        ).size;
        if (!myScheduleCount) return;
        if (!window.confirm(`내가 표시한 ${myScheduleCount}일을 모두 지울까요? 이 작업은 되돌릴 수 없습니다.`)) return;

        const button = document.getElementById('btn-clear-my-schedule');
        setButtonLoading(button, true, '초기화 중');
        try {
            await Database.clearMySchedules(AppState.user.roomCode);
            await fetchAndRenderAll({ silent: true });
            showToast('내 일정을 모두 초기화했습니다.', 'restart_alt');
        } catch (error) {
            showToast(getErrorMessage(error, '일정 초기화에 실패했습니다.'), 'error');
        } finally {
            setButtonLoading(button, false);
            renderParticipants();
        }
    });
    document.getElementById('btn-back-to-landing').addEventListener('click', async () => {
        await resetToLanding();
        document.getElementById('input-room-code').value = '';
        document.getElementById('form-join').classList.remove('hidden');
        document.getElementById('form-create').classList.add('hidden');
        document.getElementById('tab-join').className =
            'py-2.5 text-sm font-semibold rounded-lg bg-gray-800 text-white shadow-sm transition';
        document.getElementById('tab-create').className =
            'py-2.5 text-sm font-semibold rounded-lg text-gray-400 hover:text-white transition';
        document.getElementById('input-room-code').focus();
        showToast('방 정보는 그대로 유지됩니다. 다른 초대 코드를 입력하세요.', 'meeting_room');
    });
    document.getElementById('btn-edit-nickname').addEventListener('click', () => {
        document.getElementById('input-edit-nickname').value = AppState.user.nickname;
        openModal('modal-nickname');
    });
    document.getElementById('btn-save-nickname').addEventListener('click', async () => {
        const nickname = document.getElementById('input-edit-nickname').value.trim();
        if (!nickname) return showToast('닉네임을 입력해 주세요.', 'warning');
        try {
            await Database.renameParticipant(AppState.user.roomCode, nickname);
            AppState.user.nickname = nickname;
            localStorage.setItem('inverse_calendar_nick', nickname);
            await fetchAndRenderAll({ silent: true });
            closeModal('modal-nickname');
            showToast('닉네임을 변경했습니다.', 'edit');
        } catch (error) {
            showToast(getErrorMessage(error, '닉네임 변경에 실패했습니다.'), 'error');
        }
    });
    document.getElementById('btn-room-settings').addEventListener('click', openRoomSettings);
    document.getElementById('input-settings-room-name').addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing) {
            event.preventDefault();
            document.getElementById('btn-save-room-settings').click();
        }
    });
    document.getElementById('btn-save-room-settings').addEventListener('click', async () => {
        const button = document.getElementById('btn-save-room-settings');
        if (button.disabled) return;
        const nameInput = document.getElementById('input-settings-room-name');
        const roomName = nameInput.value.trim();
        if (!roomName || [...roomName].length > 80) {
            showToast('방 제목은 1~80자로 입력해 주세요.', 'warning');
            nameInput.focus();
            return;
        }
        const renamedTitle = roomName !== (nameInput.dataset.originalName || '').trim() ? roomName : null;
        const finalizedDate = document.getElementById('input-settings-final-date').value;
        const finalizedChanged = finalizedDate !== (AppState.room.finalized_date || '');
        const startDate = document.getElementById('input-settings-start-date').value;
        const endDate = document.getElementById('input-settings-end-date').value;
        if ((startDate && !endDate) || (!startDate && endDate)) {
            return showToast('조율 시작일과 종료일을 모두 입력해 주세요.', 'warning');
        }
        if (startDate && startDate > endDate) {
            return showToast('종료일은 시작일보다 빠를 수 없습니다.', 'warning');
        }
        if (finalizedDate && startDate &&
            (finalizedDate < startDate || finalizedDate > endDate)) {
            return showToast('최종 약속일은 조율 범위 안에 있어야 합니다.', 'warning');
        }
        setButtonLoading(button, true, '저장 중');
        try {
            await Database.saveRoomSettings(
                AppState.user.roomCode,
                finalizedDate,
                startDate,
                endDate,
                renamedTitle
            );
            const targetDate = finalizedChanged && finalizedDate ? finalizedDate : startDate;
            if (targetDate) moveCalendarToDate(targetDate);
            const refreshed = await fetchAndRenderAll({ silent: true });
            if (!refreshed) {
                showToast('설정은 저장했지만 화면을 갱신하지 못했습니다. 새로고침해 주세요.', 'warning');
                return;
            }
            closeModal('modal-room-settings');
            if (finalizedChanged && finalizedDate && AppState.room.finalized_date === finalizedDate) {
                animateFinalizedDate();
            }
            showToast('방 설정을 저장했습니다.', 'event_available');
        } catch (error) {
            const missingRenameFunction = renamedTitle !== null && error.code === 'PGRST202';
            showToast(missingRenameFunction
                ? '방 제목 변경 기능의 서버 설정이 필요합니다. 관리자에게 알려주세요.'
                : getErrorMessage(error, '방 설정에 실패했습니다.'), 'error');
        } finally {
            setButtonLoading(button, false);
        }
    });
    document.getElementById('btn-leave-room').addEventListener('click', async () => {
        if (!window.confirm('이 방에서 나갈까요? 내가 표시한 일정도 삭제됩니다.')) return;
        try {
            await Database.leaveRoom(AppState.user.roomCode);
            await resetToLanding();
            showToast('방에서 나왔습니다.', 'logout');
        } catch (error) {
            showToast(getErrorMessage(error, '방 나가기에 실패했습니다.'), 'error');
        }
    });

    document.querySelectorAll('[data-close-modal]').forEach((button) => {
        button.addEventListener('click', () => closeModal(button.dataset.closeModal));
    });
    document.querySelectorAll('.app-modal').forEach((modal) => {
        modal.addEventListener('click', (event) => {
            if (event.target === modal) closeModal(modal.id);
        });
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) scheduleRealtimePause();
        else resumeRealtime().catch((error) => {
            console.error('실시간 연결 재개 실패:', error);
            setRealtimeStatus('CHANNEL_ERROR');
        });
    });
    window.addEventListener('pagehide', () => {
        clearRealtimePauseTimer();
        if (AppState.realtimeChannel) {
            supabaseClient.removeChannel(AppState.realtimeChannel);
            AppState.realtimeChannel = null;
        }
    });

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./sw.js').catch((error) => {
            console.warn('서비스 워커 등록 실패:', error);
        });
    }
});
