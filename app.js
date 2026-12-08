const $ = (selector) => document.querySelector(selector);

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
}[char]));

const localDate = (date = new Date()) => [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
].join('-');

const today = localDate();

const displayDate = (date) => date
    ? new Date(date + 'T12:00:00').toLocaleDateString('en-CA', {
        month: 'short',
        day: 'numeric'
    })
    : 'No due date';

const session = localStorage.getItem('anchor-demo-id') || crypto.randomUUID();
localStorage.setItem('anchor-demo-id', session);

let page = 'today';
let tasks = [];
let checkins = [];
let journal = [];
let profile = null;
let profilePhoto = '';
let photoLoading = false;
let photoRequest = 0;
let selectedDay = '';
const busyTasks = new Set();
let editing = null;
let filter = 'All';
let query = '';
let month = new Date();
let online = false;

const pages = ['today', 'tasks', 'calendar', 'journal', 'insights', 'profile'];
const energyNames = ['Very low', 'Low', 'Steady', 'High', 'Very high'];
const categories = ['Academic', 'Personal', 'Work', 'Well-being'];
const journalPrompts = [
    'What went well today?',
    'What felt difficult today?',
    'What could be put down for now?',
    'What do I need more or less of tomorrow?',
    'What is one thing I am proud of?'
];

const categoryName = (category) => category === 'School' ? 'Academic' : category;

// Rule-based suggestions: no external AI service or personal data transmission.
function suggestSteps(title, category) {
    const text = title.toLowerCase();
    if (/\b(assignment|essay|report|project|presentation|paper)\b/.test(text)) {
        return ['Open the brief or requirements', 'Create or open the working document',
            'Identify the first deliverable', 'Work on the first step', 'Review and submit when ready'];
    }
    if (/\b(email|message|reply|contact)\b/.test(text)) {
        return ['Open the relevant message or contact', 'Write a short draft', 'Review and send it'];
    }
    if (/\b(study|exam|test|quiz|lecture|notes|reading)\b/.test(text)) {
        return ['Gather the material', 'Choose one topic to start with',
            'Review that topic', 'Write a short summary or practice question'];
    }
    if (/\b(groceries|shopping|shop|errands)\b/.test(text)) {
        return ['Make a short list', 'Decide when and where to go', 'Get the items on the list'];
    }
    if (/\b(clean|laundry|tidy|organize)\b/.test(text)) {
        return ['Choose one small area or group of items', 'Gather what you need',
            'Start with one item or a short session', 'Put away what you have finished'];
    }
    if (/\b(co-op|coop|placement|resume|résumé|job|application)\b/.test(text)) {
        return ['Find the relevant opportunity or requirements', 'Gather the documents you need',
            'Prepare the first part', 'Review and send or save your progress'];
    }
    if (/\b(pay|bill|payment)\b/.test(text)) {
        return ['Find the bill or payment details', 'Confirm the amount and due date',
            'Complete the payment when ready', 'Keep a confirmation'];
    }
    const context = categoryName(category);
    if (context === 'Academic') return ['Open the relevant course materials',
        'Identify the smallest first action', 'Work on that action', 'Review what remains'];
    if (context === 'Work') return ['Gather the relevant information',
        'Clarify the expected outcome', 'Complete one small action', 'Review the next step'];
    if (context === 'Well-being') return ['Decide what feels helpful right now',
        'Prepare what you need', 'Try one manageable action', 'Check how you feel and adjust'];
    return ['Decide what needs to be done', 'Gather what you need',
        'Start with one small action', 'Review what remains'];
}

function readSteps(record, input) {
    const seen = new Set();
    const previous = new Map((record?.steps || []).map((step) => [step.text, step.done]));
    return input.split(/\r?\n/).map((line) => line.trim()).filter((line) => {
        if (!line || seen.has(line)) return false;
        seen.add(line);
        return true;
    }).map((text) => ({ text, done: previous.get(text) === true }));
}

function stepList(task) {
    const steps = task.steps || [];
    if (!steps.length) return '';
    const done = steps.filter((step) => step.done).length;
    return `
        <details class="step-list" ${task.status === 'Open' ? 'open' : ''}>
            <summary>Small steps <span class="step-count">${done} of ${steps.length}</span></summary>
            <div class="step-items">
                ${steps.map((step, index) => `
                    <button type="button" class="step-item ${step.done ? 'step-done' : ''}"
                        data-action="toggle-step" data-id="${esc(task.id)}" data-index="${index}"
                        aria-pressed="${step.done}">
                        <span class="step-check" aria-hidden="true">${step.done ? '✓' : ''}</span>
                        <span>${esc(step.text)}</span>
                    </button>
                `).join('')}
            </div>
        </details>
    `;
}


const notice = (message) => {
    $('#notice').textContent = message;
};

// === API // ===

async function api(path, method = 'GET', data) {
    let response;

    try {
        response = await fetch('/api/' + path, {
            method,
            headers: {
                'Content-Type': 'application/json',
                'X-Demo-Session': session
            },
            ...(data ? { body: JSON.stringify(data) } : {})
        });
    } catch {
        throw new Error('Cannot connect to the server. Open the app at http://localhost:3000 after running npm start.');
    }

    let json;

    try {
        json = await response.json();
    } catch {
        throw new Error('Database unavailable. Run npm start and open http://localhost:3000.');
    }

    if (!response.ok) {
        throw new Error(json?.error || 'Unable to save.');
    }

    return json;
}

async function load() {
    try {
        const [savedTasks, savedCheckins, savedJournal, profiles] = await Promise.all(
            ['tasks', 'checkins', 'journal', 'profiles'].map((kind) => api(kind))
        );
        tasks = savedTasks;
        checkins = savedCheckins;
        journal = savedJournal;
        profile = profiles?.[0] || null;

        online = true;
        notice('');
        render();
        return true;
    } catch (error) {
        online = false;
        notice(error.message + ' Saved records could not be loaded.');
        render();
        return false;
    }
}

const sortTasks = (a, b) =>
    (a.status === 'Done') - (b.status === 'Done') ||
    (a.due || '9999').localeCompare(b.due || '9999') ||
    ({ High: 0, Normal: 1, Low: 2 }[a.priority] -
        { High: 0, Normal: 1, Low: 2 }[b.priority]);

const todayCheck = () => checkins.find((checkin) => checkin.date === today);
const active = () => tasks.filter((task) => task.status === 'Open').sort(sortTasks);

function taskRow(task) {
    const complete = task.status === 'Done';
    const isUrgent = !complete && task.due && task.due <= today;
    const dueText = task.due && task.due < today
        ? 'Overdue · ' + displayDate(task.due)
        : task.due === today
            ? 'Due today'
            : displayDate(task.due);

    return `
        <div class="task-row ${complete ? 'done' : ''}">
            <button
                class="tick"
                data-action="toggle"
                data-id="${esc(task.id)}"
                aria-label="${complete ? 'Reopen' : 'Complete'} ${esc(task.title)}"
                aria-pressed="${complete}"
            >${complete ? '✓' : ''}</button>

            <div class="task-main">
                <div class="task-title">${esc(task.title)}</div>

                <div class="meta">
                    <span class="tag">${esc(categoryName(task.category))}</span>
                    <span class="tag">Effort ${task.effort}/5</span>
                    <span class="due ${isUrgent ? 'urgent' : ''}">
                        ${esc(dueText)}
                    </span>
                    ${task.priority === 'High'
                        ? '<span class="due urgent">High priority</span>'
                        : ''}
                </div>

                ${task.nextAction
                    ? '<p class="next">Next: ' + esc(task.nextAction) + '</p>'
                    : ''}
                ${stepList(task)}
            </div>

            <button
                class="dots"
                data-action="edit-task"
                data-id="${esc(task.id)}"
                aria-label="Edit ${esc(task.title)}"
            >Edit</button>
        </div>
    `;
}

const empty = (text) => `<p class="empty">${text}</p>`;

const heading = (title, subtitle, button = '') => `
    <div class="heading-row">
        <div>
            <h1>${title}</h1>
            <p class="sub" style="margin-bottom: 0">${subtitle}</p>
        </div>
        ${button}
    </div>
`;

const addBtn = (label, action) => `
    <button class="primary" data-action="${action}">+ ${label}</button>
`;

// === dash // ===

function todayView() {
    const checkin = todayCheck();
    const open = active();
    const suggested = checkin
        ? open.filter((task) => task.effort <= checkin.energy && !(task.due && task.due <= today))
        : open.filter((task) => !(task.due && task.due <= today));
    const urgent = open.filter((task) => task.due && task.due <= today);
    const completed = tasks.filter((task) => task.status === 'Done').length;
    const progress = tasks.length ? completed / tasks.length * 100 : 0;

    const checkinMessage = checkin
        ? 'Your reported energy is ' + esc(energyNames[checkin.energy - 1].toLowerCase()) +
            'Change this at anytime.'
        : 'Take a moment to reflect.';


    const suggestionMessage = checkin
        ? 'Estimated effort ≤ your reported energy (' + checkin.energy +
            '/5). A suggestion, not a rule.'
        : 'Starting point. Check in to find tasks that match your energy.';

    const suggestedRows = suggested.slice(0, 5).map(taskRow).join('') ||
        empty(checkin ? 'Choose any task or take a break.' :
            'Add a task.');

    return heading(
        'Today',
        '“It is during our darkest moments that we must focus to see the light.” - Aristotle.',
        addBtn('New task', 'new-task')
    ) + `
        <section class="overview" aria-label="Your task overview">
            <div class="metric">
                <span class="metric-label"><i class="metric-dot"></i> To-do</span>
                <strong>${open.length}</strong>
                <span class="metric-detail">To work on</span>
            </div>
            <div class="metric">
                <span class="metric-label"><i class="metric-dot warm"></i> Due / Overdue</span>
                <strong>${urgent.length}</strong>
                <span class="metric-detail">Deadlines</span>
            </div>
            <div class="metric">
                <span class="metric-label"><i class="metric-dot done-dot"></i> Completed</span>
                <strong>${completed}</strong>
                <span class="metric-detail">${tasks.length} tasks complete </span>
            </div>
        </section>

        <div class="today-layout">
            <!-- Tasks are the primary focus of today's workspace. -->
            <section class="card planner-panel">
                <div class="panel-header">
                    <div>
                        <span class="eyebrow">Your workspace</span>
                        <h2>Today's priorities</h2>
                    </div>
                    <button class="outline small-btn" data-nav="tasks">All tasks →</button>
                </div>

                <div class="planner-section">
                    <div class="section-title">
                        <span class="section-icon urgent-icon" aria-hidden="true">!</span>
                        <h3>Needs attention</h3>
                        <span class="count-pill">${urgent.length}</span>
                    </div>
                    <p class="tiny">Due today / Overdue.</p>
                    ${urgent.map(taskRow).join('') ||
                        empty('Nothing due today.')}
                </div>

                <div class="planner-section">
                    <div class="section-title">
                        <span class="section-icon energy-icon" aria-hidden="true">✳</span>
                        <h3>${checkin ? 'Within your energy' : 'General tasks'}</h3>
                        <span class="count-pill">${suggested.length}</span>
                    </div>
                    <p class="tiny">${suggestionMessage}</p>
                    ${suggestedRows}
                </div>
            </section>

            <aside class="today-side" aria-label="Daily wellness and progress">
                <section class="card check">
                    <div class="check-top">
                        <span class="eyebrow">Daily check-in</span>
                        <span class="optional-pill">Optional</span>
                    </div>
                    <h2>How are you feeling today?</h2>
                    <p class="sub">${checkinMessage}</p>

                    <p class="quiz-card-detail">
                        ${checkin ? 'Your check-in is saved. You can update it anytime.' : '4 questions · About 1 minute'}
                    </p>

                    <button class="primary check-button" data-action="checkin">
                        ${checkin ? 'Edit check-in' : 'Start check-in'} <span aria-hidden="true">→</span>
                    </button>
                </section>

                <section class="card progress-card">
                    <span class="eyebrow">Your plan</span>
                    <h2>A little at a time.</h2>
                    <div class="progress-label">
                        <strong>${completed} of ${tasks.length}</strong>
                        <span>tasks completed</span>
                    </div>
                    <div class="progress" aria-label="${completed} of ${tasks.length} tasks complete">
                        <span style="width: ${progress}%"></span>
                    </div>
                    <button class="quiet" data-nav="tasks">See all tasks →</button>
                </section>
            </aside>
        </div>
    `;
}

// === tasks, calendar, journal, profile // ===

function tasksView() {
    const shown = tasks.filter((task) => {
        const matchesFilter =
            filter === 'All' ||
            filter === task.status ||
            filter === categoryName(task.category) ||
            (
                filter === 'Within energy-level' &&
                todayCheck() &&
                task.effort <= todayCheck().energy &&
                task.status === 'Open'
            );

        const matchesSearch = [
            task.title, task.nextAction, task.description, ...(task.steps || []).map((step) => step.text)
        ].join(' ').toLowerCase().includes(query.toLowerCase());

        return matchesFilter && matchesSearch;
    }).sort(sortTasks);

    const options = [
        'All', 'Open', 'Done', 'Within energy-level',
        'Academic', 'Work', 'Personal', 'Well-being'
    ].map((option) => `
        <option ${option === filter ? 'selected' : ''}>${option}</option>
    `).join('');

    return heading(
        'Tasks',
        'Write it down here, so you do not have to remember everything.',
        addBtn('New task', 'new-task')
    ) + `
        <section class="card">
            <div class="search">
                <input
                    id="search"
                    aria-label="Search tasks"
                    placeholder="Search tasks…"
                    value="${esc(query)}"
                >
                <select id="filter" aria-label="Filter tasks">${options}</select>
            </div>

            ${filter === 'Within energy' && !todayCheck()
                ? empty('Add a check-in before using the energy filter.')
                : ''}

            <div id="task-list">
                ${shown.map(taskRow).join('') || empty('No matching tasks.')}
            </div>
        </section>
    `;
}

function calendarView() {
    const year = month.getFullYear();
    const monthIndex = month.getMonth();
    const first = new Date(year, monthIndex, 1).getDay();
    const count = new Date(year, monthIndex + 1, 0).getDate();

    const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
        .map((day) => '<div class="day-label">' + day + '</div>').join('');

    const blanks = Array.from({ length: first }, () => '<div></div>').join('');

    const days = Array.from({ length: count }, (_, i) => {
        const date = localDate(new Date(year, monthIndex, i + 1));
        const dueTasks = tasks.filter((task) => task.due === date);

        return `
            <button
                class="day ${date === today ? 'current' : ''} ${date === selectedDay ? 'selected-day' : ''}"
                aria-pressed="${date === selectedDay}"
                data-action="day"
                data-date="${date}"
                aria-label="${date}, ${dueTasks.length} tasks"
            >
                <strong>${i + 1}</strong>
                ${dueTasks.length ? '<small class="day-count">' + dueTasks.length +
                    (dueTasks.length === 1 ? ' task' : ' tasks') + '</small>' : ''}
            </button>
        `;
    }).join('');

    return heading(
        'Calendar',
        'Your deadlines.',
        addBtn('New task', 'new-task')
    ) + `
        <section class="card">
            <div class="section-head">
                <h2>${month.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })}</h2>
                <div>
                    <button class="outline" data-action="prev" aria-label="Last month">←</button>
                    <button class="outline" data-action="next" aria-label="Next month">→</button>
                </div>
            </div>

            <div class="calendar">${labels}${blanks}${days}</div>

            <p class="tiny" style="margin-top: 15px">
                Select a date to view tasks or add deadlines.
            </p>
            <div id="day-tasks">${selectedDay ? dayDetails(selectedDay) : ''}</div>
        </section>
    `;
}

function dayDetails(date) {
    const entries = tasks.filter((task) => task.due === date).sort(sortTasks);
    return `
        <div class="section-head day-detail-head">
            <h2>${esc(displayDate(date))}</h2>
            <button class="primary" data-action="new-task" data-date="${esc(date)}">+ Task</button>
        </div>
        ${entries.map(taskRow).join('') || empty('No tasks due.')}
    `;
}

function journalView() {
    const entries = [...journal]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((entry) => `
            <article class="card">
                <div class="section-head">
                    <span class="eyebrow">${displayDate(entry.date)} REFLECTION</span>
                    <button class="quiet" data-action="edit-journal" data-id="${esc(entry.id)}">
                        Edit →
                    </button>
                </div>
                <h2>${esc(entry.title)}</h2>
                ${entry.prompt ? `<p class="journal-prompt">${esc(entry.prompt)}</p>` : ''}
                <p class="journal-entry">${esc(entry.body)}</p>
            </article>
        `).join('');

    return heading(
        'Journal',
        'Write what you feel matters.',
        addBtn('New entry', 'new-journal')
    ) + `
        <div class="stack">
            <section class="card journal-starters">
                <span class="eyebrow">Begin here</span>
                <h2>Reflect on...</h2>
                <p class="sub">Choose a prompt / write freely. You can skip any question you do not wish to answer.</p>
                <div class="prompt-list">
                    ${journalPrompts.map((prompt, index) => `
                        <button class="prompt-button" data-action="journal-prompt" data-index="${index}">
                            <span>${esc(prompt)}</span><span aria-hidden="true">→</span>
                        </button>
                    `).join('')}
                </div>
            </section>
            ${entries || '<section class="card">' +
                empty('Nothing yet.') +
                '</section>'}
        </div>
    `;
}

function insightsView() {
    const dates = Array.from({ length: 7 }, (_, i) => {
        const date = new Date();
        date.setDate(date.getDate() - 6 + i);
        return localDate(date);
    });

    const bars = dates.map((date) => {
        const checkin = checkins.find((entry) => entry.date === date);

        return `
            <div class="bar-wrap">
                <span>${checkin ? checkin.energy + '/5' : '—'}</span>
                <div class="bar" style="height: ${checkin ? checkin.energy * 19 : 0}px"></div>
                <span>${date.slice(5)}</span>
            </div>
        `;
    }).join('');

    const history = [...checkins]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((checkin) => `
            <div class="task-row">
                <div class="task-main">
                    <strong>${esc(displayDate(checkin.date))}</strong>
                    <div class="meta">
                        <span class="tag">Energy ${checkin.energy}/5</span>
                        <span class="tag">${esc(checkin.mood)}</span>
                    </div>
                    ${checkin.sleep !== null
                        ? '<p class="next">Sleep: ' + checkin.sleep + ' h (self-reported)</p>'
                        : ''}
                </div>
                <button class="quiet" data-action="edit-checkin" data-id="${esc(checkin.id)}">
                    Edit
                </button>
            </div>
        `).join('');

    return heading(
        'Insights',
        'Look back.',
        addBtn('Check-in', 'checkin')
    ) + `
        <div class="grid">
            <section class="card">
                <span class="eyebrow">LAST WEEK</span>
                <h2>Energy</h2>
                <div class="chart">${bars}</div>
                <p class="tiny" style="margin-top: 12px">
                    Missing days are unreported.
                </p>
            </section>

            <section class="card">
                <h2>Past check-ins</h2>
                ${history || empty('No check-ins yet.')}
            </section>
        </div>
    `;
}

function avatar(photo, name, cssClass = '') {
    const safe = typeof photo === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo);
    return safe ? `<img class="avatar ${cssClass}" src="${esc(photo)}" alt="Profile picture">` :
        `<div class="avatar avatar-placeholder ${cssClass}" aria-hidden="true">${esc((name || 'A').trim().charAt(0).toUpperCase() || 'A')}</div>`;
}

function profileView() {
    const current = profile || {};
    const details = [['Age', current.age], ['School', current.school],
        ['Program', current.program], ['Background', current.background]];
    return heading('Profile', 'This space is your own.') + `
        <div class="stack">
            <section class="card profile-card">
                <div class="profile-hero">
                    ${avatar(current.photo, current.name)}
                    <div class="profile-name">
                        <span class="eyebrow">Your profile</span>
                        <h2>${esc(current.name || 'Your name')}</h2>
                        <p class="tiny">${esc(current.school || 'Add some information about yourself.')}</p>
                    </div>
                    <button class="outline" data-action="edit-profile">Edit profile</button>
                </div>
                <dl class="profile-details">
                    ${details.map(([label, value]) => `
                        <div><dt>${label}</dt><dd>${value === null || value === undefined || value === '' ? 'Not added' : esc(value)}</dd></div>
                    `).join('')}
                </dl>
                ${current.bio ? `<p class="profile-bio">${esc(current.bio)}</p>` : ''}
            </section>
            <section class="card">
                <h2>Appearance</h2>
                <p class="sub">Light or dark mode.</p>
                <button class="outline" data-action="theme">Toggle theme</button>
            </section>
            <section class="card">
                <h2>Your data</h2>
                <p class="sub">Remove tasks, check-ins, entries and profile from this session.</p>
                <p class="tiny">Database connection: ${online ? 'Available' : 'Unavailable'}</p>
                <button class="outline danger" data-action="clear" ${online ? '' : 'disabled'}>Delete all saved information</button>
            </section>
        </div>
    `;
}

// === nav // ===

const views = {
    today: todayView,
    tasks: tasksView,
    calendar: calendarView,
    journal: journalView,
    insights: insightsView,
    profile: profileView
};

function render() {
    document.querySelectorAll('[data-page]').forEach((button) => {
        const selected = button.dataset.page === page;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-current', selected ? 'page' : 'false');
        button.setAttribute('aria-label', button.querySelector('span').textContent.trim());
    });

    $('#view').innerHTML = (views[page] || todayView)();
}

function navigate(nextPage) {
    page = nextPage;
    query = '';
    filter = 'All';
    location.hash = nextPage;
    render();
    window.scrollTo(0, 0);
}

function field(label, name, value = '', type = 'text', extra = '') {
    return `
        <label>
            ${label}
            <input name="${name}" type="${type}" value="${esc(value)}" ${extra}>
        </label>
    `;
}

function area(label, name, value = '', extra = '') {
    return `
        <label>
            ${label}
            <textarea name="${name}" ${extra}>${esc(value)}</textarea>
        </label>
    `;
}

function select(label, name, options, value) {
    const items = options.map((option) => `
        <option value="${esc(option)}" ${String(option) === String(value) ? 'selected' : ''}>
            ${option === '' ? 'Write freely (no prompt)' : esc(option)}
        </option>
    `).join('');

    return `
        <label>
            ${label}
            <select name="${name}">${items}</select>
        </label>
    `;
}

function checkinQuiz(current, record, defaults) {
    const energy = defaults.energy ?? current.energy;

    const energyOptions = energyNames.map((name, index) => {
        const value = index + 1;

        return `
            <label class="quiz-option">
                <input type="radio" name="energy" value="${value}"
                    ${energy === value ? 'checked' : ''} required>
                <span>${value} · ${esc(name)}</span>
            </label>
        `;
    }).join('');

    const moodOptions = ['Low', 'Flat', 'Okay', 'Good', 'Great', 'Not specified']
        .map((mood) => `
            <label class="quiz-option">
                <input type="radio" name="mood" value="${mood}"
                    ${(current.mood || 'Not specified') === mood ? 'checked' : ''}>
                <span>${mood === 'Not specified' ? 'Prefer not to say' : mood}</span>
            </label>
        `).join('');

    return `
        <div class="checkin-quiz" data-step="0">
            <div class="quiz-top">
                <span class="eyebrow" id="quiz-progress" aria-live="polite">
                    Question 1 / 4
                </span>
                <button type="button" class="quiet" id="quiz-back" hidden>
                    ← Back
                </button>
            </div>
            <div class="quiz-progress-track" aria-hidden="true">
                <span id="quiz-progress-fill"></span>
            </div>

            <div class="quiz-step">
                <h3 tabindex="-1">How much energy do you have?</h3>
                <p class="tiny">Choose what feels right for you.</p>
                ${field('Check-in date', 'date', current.date || today, 'date', record ? 'readonly' : 'required')}
                <div class="quiz-options" role="group" aria-label="Energy level">
                    ${energyOptions}
                </div>
            </div>

            <div class="quiz-step" hidden>
                <h3 tabindex="-1">How are you feeling today?</h3>
                <p class="tiny">This is optional. There is no right or wrong answer.</p>
                <div class="quiz-options" role="group" aria-label="Mood">
                    ${moodOptions}
                </div>
            </div>

            <div class="quiz-step" hidden>
                <h3 tabindex="-1">How much sleep did you get last night?</h3>
                <p class="tiny">Estimate is fine, leave blank if you are unsure.</p>
                ${field('How much sleep did you get last night? (optional)', 'sleep', current.sleep ?? '', 'number', 'min="0" max="24" step="0.5"')}
            </div>

            <div class="quiz-step" hidden>
                <h3 tabindex="-1">What would make today feel more manageable?</h3>
                <p class="tiny">You can skip this question.</p>
                ${area('Your thoughts (optional)', 'note', current.note, 'maxlength="1500"')}
            </div>
        </div>
    `;
}

function showQuizStep(index, focus = true) {
    const quiz = $('.checkin-quiz');
    const steps = [...quiz.querySelectorAll('.quiz-step')];
    const last = steps.length - 1;

    quiz.dataset.step = index;

    steps.forEach((step, i) => {
        step.hidden = i !== index;
    });

    $('#quiz-progress').textContent = 'Question ' + (index + 1) + ' of ' + steps.length;
    $('#quiz-progress-fill').style.width = ((index + 1) / steps.length * 100) + '%';
    $('#quiz-back').hidden = index === 0;
    $('#editor [type="submit"]').textContent = index === last ? 'Save check-in' : 'Next →';

    if (focus) {
        $('#fields').scrollTop = 0;
        steps[index].querySelector('h3').focus({ preventScroll: true });
    }
}

function advanceCheckinQuiz() {
    const quiz = $('.checkin-quiz');
    if (!quiz) return false;

    const index = Number(quiz.dataset.step);

    if (index < quiz.querySelectorAll('.quiz-step').length - 1) {
        showQuizStep(index + 1);
        return true;
    }

    return false;
}

function openEditor(kind, record = null, defaults = {}) {
    editing = { kind, record };

    const current = record || defaults;
    const names = { tasks: 'task', checkins: 'check-in', journal: 'journal entry', profiles: 'profile' };

    $('#modal-title').textContent = kind === 'profiles' ? 'Edit profile' : (record ? 'Edit ' : 'New ') + names[kind];

    let html = '';

    if (kind === 'tasks') {
        html =
            field('Task title *', 'title', current.title, 'text', 'required maxlength="120"') +
            area('Notes (optional)', 'description', current.description, 'maxlength="1500"') +
            field(
                'Next action (optional)',
                'nextAction',
                current.nextAction,
                'text',
                'maxlength="200"'
            ) +
            '<div class="double">' +
                field('Due date (optional)', 'due', current.due, 'date') +
                select(
                    'Category',
                    'category',
                    categories,
                    categoryName(current.category) || 'Academic'
                ) +
                select('Effort (1–5)', 'effort', [1, 2, 3, 4, 5], current.effort || 3) +
                select('Priority', 'priority', ['Low', 'Normal', 'High'], current.priority || 'Normal') +
            '</div>' +
            `<div class="step-editor">
                <div class="section-head">
                    <h3>Break it down</h3>
                    <button type="button" class="outline small-btn" data-action="suggest-steps">Suggest steps</button>
                </div>
                <p class="tiny">Start with one small action. Edit the suggestions, or add your own, one per line.</p>
                ${area('Small steps', 'stepsText', (current.steps || []).map((step) => step.text).join('\n'),
                    'maxlength="2400" placeholder="One per line"')}
                <label class="inline-check"><input type="checkbox" name="autoSteps" ${record ? '' : 'checked'}>
                    Suggest steps automatically if the list is blank</label>
            </div>`;
    }

    if (kind === 'checkins') {
        html = checkinQuiz(current, record, defaults);
    }

    if (kind === 'journal') {
        html =
            field('Date *', 'date', current.date || today, 'date', 'required') +
            field('Title *', 'title', current.title, 'text', 'required maxlength="120"') +
            `<div class="journal-prompt-box"><h3>Optional writing prompt</h3>
                ${select('Choose a question, or write freely', 'prompt', ['', ...journalPrompts], current.prompt || '')}
                <p id="selected-prompt" class="journal-prompt" ${current.prompt ? '' : 'hidden'}>${esc(current.prompt)}</p>
                <p class="tiny">There is no right answer. You can reflect on anything.</p></div>` +
            area('Reflection *', 'body', current.body, 'required maxlength="4000" placeholder="Write whatever feels useful..."');
    }

    if (kind === 'profiles') {
        profilePhoto = current.photo || '';
        photoLoading = false;
        photoRequest++;
        html = `<div class="photo-editor">
            <div id="photo-preview">${avatar(profilePhoto, current.name)}</div>
            <div>
                <label>Profile picture (optional)
                    <input id="profile-photo" type="file" accept="image/jpeg,image/png,image/webp">
                </label>
                <button type="button" class="quiet" data-action="remove-photo">Remove picture</button>
                <p class="tiny">JPG, PNG or WebP · up to 10 MB</p>
            </div>
        </div>` +
            field('Name (optional)', 'name', current.name, 'text', 'maxlength="80"') +
            field('Age (optional)', 'age', current.age ?? '', 'number', 'min="1" max="120"') +
            field('School (optional)', 'school', current.school, 'text', 'maxlength="120"') +
            field('Program (optional)', 'program', current.program, 'text', 'maxlength="120"') +
            area('Background (optional)', 'background', current.background, 'maxlength="500" placeholder="Where are you from? What are your interests and experiences?"') +
            area('A little about me (optional)', 'bio', current.bio, 'maxlength="1000"');
    }

    $('#fields').innerHTML = html;
    $('#form-error').textContent = '';
    document.querySelector('.delete')?.remove();

    if (record && kind !== 'profiles') {
        document.querySelector('.modal-actions').insertAdjacentHTML(
            'afterbegin',
            '<button type="button" class="outline delete" data-action="delete">Delete</button>'
        );
    }

    $('#editor [type="submit"]').textContent = 'Save';
    $('#dialog').showModal();

    if (kind === 'checkins') {
        $('#quiz-back').addEventListener('click', () => {
            showQuizStep(Number($('.checkin-quiz').dataset.step) - 1);
        });

        showQuizStep(0);
    }
}

$('#editor').addEventListener('submit', async (event) => {
    event.preventDefault();

    const { kind, record } = editing;

    if (kind === 'checkins' && advanceCheckinQuiz()) return;

    const data = Object.fromEntries(new FormData(event.currentTarget));
    $('#form-error').textContent = '';

    if (kind === 'tasks') {
        data.effort = Number(data.effort);
        data.status = record?.status || 'Open';
        const text = data.stepsText || '';
        if (!text.trim() && data.autoSteps) {
            data.steps = suggestSteps(data.title, data.category).map((text) => ({ text, done: false }));
        } else {
            data.steps = readSteps(record, text);
        }
        delete data.stepsText;
        delete data.autoSteps;
    }

    if (kind === 'checkins') {
        data.energy = Number(data.energy);
        data.sleep = data.sleep === '' ? null : Number(data.sleep);
    }

    if (kind === 'profiles') {
        if (photoLoading) {
            $('#form-error').textContent = 'Wait until your picture is ready.';
            return;
        }
        data.age = data.age === '' ? null : Number(data.age);
        data.photo = profilePhoto;
    }

    const submit = event.currentTarget.querySelector('[type=submit]');
    submit.disabled = true;

    try {
        await api(kind + (record ? '/' + record.id : ''), record ? 'PUT' : 'POST', data);
        $('#dialog').close();

        if (await load()) notice('Saved.');
    } catch (error) {
        $('#form-error').textContent = error.message;
    } finally {
        submit.disabled = false;
    }
});

$('#dismiss').onclick = $('#cancel').onclick = () => {
    photoRequest++;
    photoLoading = false;
    $('#dialog').close();
};

$('#dialog').addEventListener('close', () => {
    photoRequest++;
    photoLoading = false;
});

function theme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('anchor-theme', next);
    syncTheme();
}

$('#theme').onclick = theme;
document.documentElement.dataset.theme = localStorage.getItem('anchor-theme') || 'light';

function syncTheme() {
    const dark = document.documentElement.dataset.theme === 'dark';
    $('#theme').setAttribute('aria-label', dark ? 'Toggle light mode' : 'Toggle dark mode');
    $('#theme').setAttribute('aria-pressed', String(dark));
}
syncTheme();

// Resize the uploaded image locally before saving it with the profile.
async function resizePhoto(file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
        throw new Error('Choose a JPG, PNG or WebP image under 10 MB.');
    }
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const side = Math.min(img.width, img.height);
        if (!side) throw new Error('Image could not be read.');
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 320;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 320, 320);
        ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 320, 320);
        const photo = canvas.toDataURL('image/jpeg', 0.78);
        if (photo.length > 200000) throw new Error('Picture is too large after resizing.');
        return photo;
    } finally {
        URL.revokeObjectURL(url);
    }
}

document.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    if (!button) return;

    if (button.dataset.page) return navigate(button.dataset.page);
    if (button.dataset.nav) return navigate(button.dataset.nav);

    const { action, id } = button.dataset;
    if (!action) return;

    try {
        switch (action) {
            case 'new-task':
                openEditor('tasks', null, { due: button.dataset.date || '' });
                break;

            case 'edit-task':
                openEditor('tasks', tasks.find((task) => task.id === id));
                break;

            case 'new-journal':
                openEditor('journal');
                break;

            case 'journal-prompt':
                openEditor('journal', null, { prompt: journalPrompts[Number(button.dataset.index)] });
                break;

            case 'edit-profile':
                openEditor('profiles', profile);
                break;

            case 'remove-photo':
                photoRequest++;
                photoLoading = false;
                profilePhoto = '';
                $('#profile-photo').value = '';
                $('#photo-preview').innerHTML = avatar('', $('input[name="name"]').value);
                $('#form-error').textContent = '';
                break;

            case 'suggest-steps': {
                const title = $('input[name="title"]');
                const target = $('textarea[name="stepsText"]');
                if (!title.value.trim()) {
                    $('#form-error').textContent = 'Add a title first.';
                    title.focus();
                    break;
                }
                if (target.value.trim() && !confirm('Replace list of steps with new suggestions?')) break;
                target.value = suggestSteps(title.value, $('select[name="category"]').value).join('\n');
                $('#form-error').textContent = '';
                break;
            }

            case 'toggle-step': {
                const task = tasks.find((entry) => entry.id === id);
                if (busyTasks.has(id)) break;
                const index = Number(button.dataset.index);
                if (!task?.steps?.[index]) break;
                button.disabled = true;
                busyTasks.add(id);
                try {
                    const steps = task.steps.map((step, i) => i === index ? { ...step, done: !step.done } : step);
                    await api('tasks/' + id, 'PUT', { ...task, steps });
                    if (await load()) notice(steps[index].done ? 'Step completed.' : 'Step reopened.');
                } finally {
                    busyTasks.delete(id);
                    button.disabled = false;
                }
                break;
            }

            case 'edit-journal':
                openEditor('journal', journal.find((entry) => entry.id === id));
                break;

            case 'checkin':
                openEditor('checkins', todayCheck());
                break;

            case 'edit-checkin':
                openEditor('checkins', checkins.find((entry) => entry.id === id));
                break;

            case 'toggle': {
                const task = tasks.find((entry) => entry.id === id);
                if (!task || busyTasks.has(id)) break;
                button.disabled = true;
                busyTasks.add(id);
                try {
                    await api('tasks/' + id, 'PUT', {
                        ...task,
                        status: task.status === 'Done' ? 'Open' : 'Done'
                    });

                    if (await load()) {
                        notice(task.status === 'Done' ? 'Task reopened.' : 'Completed.');
                    }
                } finally {
                    busyTasks.delete(id);
                    button.disabled = false;
                }

                break;
            }

            case 'delete':
                if (confirm('Delete this record? This action cannot be undone.')) {
                    await api(editing.kind + '/' + editing.record.id, 'DELETE');
                    $('#dialog').close();

                    if (await load()) notice('Record deleted.');
                }
                break;

            case 'prev':
            case 'next':
                month = new Date(
                    month.getFullYear(),
                    month.getMonth() + (action === 'next' ? 1 : -1),
                    1
                );
                selectedDay = '';
                render();
                break;

            case 'day':
                selectedDay = button.dataset.date;
                render();
                document.querySelector('.selected-day')?.focus();
                break;

            case 'theme':
                theme();
                break;

            case 'clear':
                if (confirm('Delete all saved information? This action cannot be undone.')) {
                    button.disabled = true;
                    await api('records', 'DELETE');
                    if (await load()) notice('All records were deleted.');
                }
                break;
        }
    } catch (error) {
        if ($('#dialog').open) $('#form-error').textContent = error.message;
        else notice(error.message);
        button.disabled = false;
    }
});

document.addEventListener('change', async (event) => {
    if (event.target.id === 'profile-photo') {
        const file = event.target.files?.[0];
        if (!file) return;
        photoLoading = true;
        const request = ++photoRequest;
        $('#form-error').textContent = '';
        try {
            const photo = await resizePhoto(file);
            if (request !== photoRequest) return;
            profilePhoto = photo;
            $('#photo-preview').innerHTML = avatar(profilePhoto, $('input[name="name"]').value);
        } catch (error) {
            if (request === photoRequest) $('#form-error').textContent = error.message;
        } finally {
            if (request === photoRequest) photoLoading = false;
        }
        return;
    }
    if (event.target.name === 'prompt') {
        const prompt = $('#selected-prompt');
        prompt.textContent = event.target.value;
        prompt.hidden = !event.target.value;
        return;
    }
    if (event.target.id === 'filter') {
        filter = event.target.value;
        render();
        $('#filter').focus();
    }
});

document.addEventListener('input', (event) => {
    if (event.target.id === 'search') {
        query = event.target.value;
        const position = event.target.selectionStart;
        render();
        $('#search').focus();
        $('#search').setSelectionRange(position, position);
    }
});

window.addEventListener('hashchange', () => {
    const nextPage = location.hash.slice(1);

    if (pages.includes(nextPage) && nextPage !== page) {
        page = nextPage;
        render();
    }
});

$('#date').textContent = new Date().toLocaleDateString('en-CA', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
});

if (pages.includes(location.hash.slice(1))) {
    page = location.hash.slice(1);
}

render();
load();