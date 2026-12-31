const { createApp, ref, computed, onMounted, watch, nextTick } = Vue;

const client = window.supabase.createClient(
    "https://nzrzcbxxqxwktocrmplg.supabase.co",
    "sb_publishable_IENWSv_n2kZ1yR2-VmV8ew_pljwvLdt"
);

createApp({
    setup() {
        const user = ref(null);
        const currentView = ref('dashboard');
        const mobileNavOpen = ref(false);
        // Belt-and-suspenders alongside overscroll-contain on the drawer's
        // own scroll area: fully locks the page behind it from scrolling
        // at all while the drawer is open, so there's no way for a scroll
        // gesture inside the drawer to move the main page underneath it.
        watch(mobileNavOpen, (isOpen) => {
            document.body.style.overflow = isOpen ? 'hidden' : '';
        });
        const navMenuRef = ref(null);
        // Drives both which top-bar category shows as active AND what the
        // left sidebar displays -- derived from currentView (not a
        // separately-managed ref) so it's always correct regardless of how
        // the user actually arrived at a given page, rather than needing to
        // be manually kept in sync from every possible navigation path.
        // Categories with no sub-items (home, meets, calendar) return null,
        // which the sidebar uses to know it should stay hidden.
        // Which category section is expanded within the mobile drawer's
        // "More" menu specifically -- an actual toggle state, unlike
        // desktop's activeNavCategory which is derived from currentView.
        // The drawer needs its own since a coach browsing categories here
        // hasn't necessarily navigated anywhere yet.
        const mobileDrawerExpanded = ref(null);
        const activeNavCategory = computed(() => {
            if (currentView.value === 'attendance') return 'practice';
            if (currentView.value === 'group-details') return groupDetailTab.value === 'attendance' ? 'practice' : 'groups';
            if (['dashboard', 'analytics', 'season-planning', 'plan-builder'].includes(currentView.value)) return 'practice';
            if (currentView.value === 'groups') return 'groups';
            if (['meets', 'meet-detail', 'create-meet', 'past-meets'].includes(currentView.value)) return 'meets';
            if (['staff', 'accounts', 'layout'].includes(currentView.value) && (myRole.value === 'owner' || myRole.value === 'admin')) return 'team';
            return null;
        });
        const drawerRef = ref(null);
        const printTarget = ref('workout'); // 'workout' | 'calendar' -- which hidden print sheet is currently active

        // NOTIFICATIONS
        // Your public VAPID key. Safe to embed in client code -- this is
        // the "public" half of the pair; the private half never goes
        // anywhere near the browser, only in the server-side sending
        // function.
        const VAPID_PUBLIC_KEY = 'BE2dlkNyAT48Z2qYERzBU8vaT9pi1H9UaJiHbzOIz2kZDv2BoBKpCFwKq--dXz28F1R_8-hDOjK3RcxdGn6CeG8';
        const NOTIFICATION_TYPES = [
            { key: 'calendar_event', label: 'New Calendar Events', roles: ['parent', 'coach', 'admin', 'owner', 'office'] },
            { key: 'meet_entry_decision', label: 'Meet Entry Approved / Declined', roles: ['parent'] },
            { key: 'meet_entry_override_needed', label: 'A Meet Entry Needs My Review', roles: ['coach', 'admin', 'owner'] },
            { key: 'attendance_reminder', label: "Attendance Not Yet Taken", roles: ['coach', 'admin', 'owner'] },
            { key: 'new_workout', label: 'New Workout Posted', roles: ['coach', 'admin', 'owner'] },
            { key: 'coach_announcement', label: 'Coach Announcements', roles: ['parent'] },
            { key: 'conversation_message', label: 'Direct Messages', roles: ['parent', 'coach', 'admin', 'owner'] },
        ];
        // Kept in sync with CACHE_NAME in sw.js -- bump both together on
        // every deploy. Appended as a query string on service-worker
        // registration below, so a browser is forced to treat the SW
        // file as genuinely new and check for an update, independent of
        // any HTTP cache-control configuration on the hosting platform.
        const SW_VERSION = 155;
        const pushSupported = ref(typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window);
        const pushSubscribed = ref(false);
        // Controls the gentle in-app "turn on notifications" banner. Shown
        // once the app decides this user hasn't been asked yet -- deferred
        // rather than firing a system dialog automatically because iOS
        // requires Notification.requestPermission() to be triggered by an
        // actual tap (a button in the banner), not called on page load.
        const showPushPrompt = ref(false);
        const notificationPrefs = ref({});
        const announcementGroups = ref([]);
        const announcementFile = ref(null);
        const isUploadingAttachment = ref(false);
        const announcementTitle = ref('');
        const announcementBody = ref('');
        const sendingAnnouncement = ref(false);
        const messageTarget = ref('team'); // 'team' | 'group' | 'family'
        const messageFamilyId = ref('');
        const directRecipientSearch = ref('');
        const messageAthleteSwimmerId = ref('');
        const broadcastHistory = ref([]);
        const conversationsList = ref([]);
        const openConversationId = ref(null);
        const conversationThread = ref([]);
        const conversationReply = ref('');
        const conversationReplyFile = ref(null);
        const dmEnabledCoaches = ref([]);
        const myConversations = ref([]);
        const openParentConvoId = ref(null);
        const selectedCoachForNewConvo = ref('');

        // ROSTER
        const swimmers = ref([]);
        const newSwimmer = ref({ first_name: '', last_name: '', birthdate: '', group_name: '', gender: '' });
        const teamParents = ref([]); // team members with role 'parent'
        const accountsList = ref([]);
        const familyAccountsMap = ref({}); // parent_user_id -> family_accounts row
        const expandedAccountId = ref(null);
        const accountSwimmersMap = ref({}); // parent_user_id -> [swimmer objects]
        const swimmerToAddId = ref('');

        // LAYOUT CUSTOMIZATION
        const ALL_TOGGLEABLE_MODULES = [
            { key: 'dashboard', label: 'Workouts', icon: '🏊' },
            { key: 'analytics', label: 'Analytics', icon: '📊' },
            { key: 'season-planning', label: 'Season Planning', icon: '🗓️' },
            { key: 'groups', label: 'Groups', icon: '👥' },
            { key: 'roster', label: 'Roster', icon: '📋' },
            { key: 'attendance', label: 'Attendance', icon: '✅' },
            { key: 'meets', label: 'Meets', icon: '🏆' },
            { key: 'calendar', label: 'Calendar', icon: '📅' },
            { key: 'staff', label: 'Staff', icon: '🧑\u200d🏫' },
            { key: 'accounts', label: 'Accounts', icon: '👤' },
        ];
        const teamModules = ref(ALL_TOGGLEABLE_MODULES.map(m => m.key));
        const layoutDraft = ref([]);
        const draggedLayoutIndex = ref(null);

        // COACH-GROUP ASSIGNMENTS
        const coachGroupLinksMap = ref({}); // { coachUserId: [groupName, ...] }
        const myAssignedGroups = ref([]);

        // CALENDAR
        const calendarEvents = ref([]);
        const newCalendarEvent = ref({ title: '', event_type: 'practice', start_date: '', start_time: '', end_time: '', location: '', notes: '', group_name: '', visibility: 'team' });
        const showNewCalendarEventForm = ref(false);
        const calendarViewDate = ref(new Date());
        const calendarVisibilityFilter = ref({ team: true, coaches: true, personal: true });
        const selectedCalendarDay = ref(null);
        const accountSearchQuery = ref('');
        const parentLinksBySwimmer = ref({}); // { swimmerId: [{linkId, parentUserId, name, email}] }
        const showSwimmerProfileFor = ref(null);
        // Best time per distinct event (distance+stroke+course), not the
        // raw times history -- one row per event showing only the fastest
        // recorded time, regardless of how many times that event was swum.
        const swimmerTopTimes = ref([]);
        const isLoadingTopTimes = ref(false);
        async function loadSwimmerTopTimes(swimmerId) {
            isLoadingTopTimes.value = true;
            try {
                const { data, error } = await client.from("swim_times").select("*").eq('swimmer_id', swimmerId);
                if (error) { console.error("Error loading top times:", error.message); swimmerTopTimes.value = []; return; }
                const best = {};
                (data || []).forEach(t => {
                    const key = `${t.distance}_${t.stroke}_${t.course}`;
                    if (!best[key] || t.time_seconds < best[key].time_seconds) best[key] = t;
                });
                swimmerTopTimes.value = Object.values(best).sort((a, b) => a.distance - b.distance);
            } finally {
                isLoadingTopTimes.value = false;
            }
        }

        // ATTENDANCE
        const attendanceDate = ref((() => {
            const tzoffset = (new Date()).getTimezoneOffset() * 60000;
            return (new Date(Date.now() - tzoffset)).toISOString().split('T')[0];
        })());
        const attendanceGroupFilter = ref('');
        const attendanceMap = ref({}); // { swimmerId: 'present'|'absent'|'excused' }
        const attendanceMarkGroup = ref(null);
        const groupAttendanceSummary = ref({}); // { groupName: percent|null }
        const swimmerAttendancePercent = ref({}); // { swimmerId: percent|null }
        const showSwimmerHistoryFor = ref(null);
        const swimmerHistoryRecords = ref([]);
        const seasonsList = ref([]);
        const selectedSeasonId = ref('');
        const showNewSeasonForm = ref(false);
        const newSeasonName = ref('');
        const newSeasonStart = ref('');
        const newSeasonEnd = ref('');

        // MEETS
        const meetsList = ref([]);
        // A meet becomes "past" starting the day after it concludes --
        // end_date if set (multi-day meets), otherwise start_date. Strictly
        // less than today, not <=, since the meet is still current through
        // its own concluding day.
        const upcomingMeetsList = computed(() => {
            const today = getLocalTodayStr();
            return meetsList.value.filter(m => (m.end_date || m.start_date) >= today);
        });
        const pastMeetsList = computed(() => {
            const today = getLocalTodayStr();
            return meetsList.value.filter(m => (m.end_date || m.start_date) < today);
        });
        // Dashboard stat card: the soonest meet that hasn't happened yet
        // (today counts as upcoming, not past). Derived directly from
        // meetsList -- no separate query needed since that's already
        // loaded whenever this is relevant.
        // Home page greeting -- based on the actual current hour, re-evaluated
        // fresh each time it's read since Date.now() isn't reactive on its own.
        const greetingTimeOfDay = computed(() => {
            const hour = new Date().getHours();
            if (hour < 12) return 'Good morning';
            if (hour < 17) return 'Good afternoon';
            return 'Good evening';
        });
        const nextUpcomingMeet = computed(() => {
            const todayStr = getLocalTodayStr();
            const upcoming = meetsList.value.filter(m => m.start_date >= todayStr);
            if (!upcoming.length) return null;
            return upcoming.reduce((soonest, m) => m.start_date < soonest.start_date ? m : soonest, upcoming[0]);
        });
        const newMeet = ref({ name: '', start_date: '', end_date: '', course: 'SCY', allow_opt_in_out: false, allow_parent_event_selection: true });
        const selectedMeet = ref(null);
        const coachEntryDeadlinePassed = computed(() => {
            const deadline = selectedMeet.value?.coach_entry_deadline;
            return deadline ? new Date() > new Date(deadline) : false;
        });
        const meetDetailTab = ref('events');
        const meetEventsList = ref([]);
        const newMeetEvent = ref({ event_number: '', gender: 'M', distance: '', stroke: 'Free', qual_time: '' });
        // Quick-builder: pick a stroke, tap the distances and genders you
        // want, and generate every combination as events in one action --
        // turns setting up a 40-event meet from 40 manual rows into a few
        // taps. Distances cover the full standard set across SCY/SCM/LCM.
        const quickBuild = ref({
            stroke: 'Free',
            distances: [],
            genders: [],
            ageMin: '',
            ageMax: '',
        });
        const quickBuildDistances = [25, 50, 100, 200, 400, 500, 800, 1000, 1500, 1650];
        const quickBuildGenders = [
            { code: 'M', label: 'Boys' },
            { code: 'F', label: 'Girls' },
            { code: 'X', label: 'Mixed' },
        ];
        function toggleQuickDistance(d) {
            const i = quickBuild.value.distances.indexOf(d);
            if (i === -1) quickBuild.value.distances.push(d);
            else quickBuild.value.distances.splice(i, 1);
        }
        function toggleQuickGender(code) {
            const i = quickBuild.value.genders.indexOf(code);
            if (i === -1) quickBuild.value.genders.push(code);
            else quickBuild.value.genders.splice(i, 1);
        }
        const isQuickBuilding = ref(false);
        async function quickBuildEvents() {
            const qb = quickBuild.value;
            if (!qb.distances.length || !qb.genders.length) {
                return alert("Pick at least one distance and one gender.");
            }
            if (isQuickBuilding.value) return;
            isQuickBuilding.value = true;
            try {
                // Continue numbering after whatever events already exist, so
                // building in multiple passes (e.g. all the Free events, then
                // all the Back events) keeps a clean running sequence.
                const existingNumbers = meetEventsList.value
                    .map(e => parseInt(e.event_number))
                    .filter(n => !isNaN(n));
                let nextNum = existingNumbers.length ? Math.max(...existingNumbers) + 1 : 1;
                const ageMin = qb.ageMin !== '' ? parseInt(qb.ageMin) : null;
                const ageMax = qb.ageMax !== '' ? parseInt(qb.ageMax) : null;
                const rows = [];
                // Distance-major, then gender -- gives a natural running
                // order like "1 Girls 50 Free, 2 Boys 50 Free, 3 Girls 100
                // Free..." rather than all one gender then all the other.
                for (const d of qb.distances) {
                    for (const g of qb.genders) {
                        rows.push({
                            meet_id: selectedMeet.value.id,
                            event_number: nextNum++,
                            gender: g,
                            distance: d,
                            stroke: qb.stroke,
                            qual_time_seconds: null,
                            age_min: ageMin,
                            age_max: ageMax,
                        });
                    }
                }
                const { error } = await client.from("meet_events").insert(rows);
                if (error) return alert("Error building events: " + error.message);
                // Reset selections but keep the stroke, so adding the next
                // stroke's events is just: change stroke, re-tap distances.
                quickBuild.value = { stroke: qb.stroke, distances: [], genders: [], ageMin: '', ageMax: '' };
                loadMeetEvents(selectedMeet.value.id);
            } finally {
                isQuickBuilding.value = false;
            }
        }
        const meetEntriesList = ref([]);
        const meetResultsList = ref([]);
        const newResultSwimmerId = ref({});
        const newResultTime = ref({});
        const isAddingResult = ref(false);
        function resultsForEvent(meetEventId) {
            return meetResultsList.value.filter(r => r.meet_event_id === meetEventId);
        }
        const overrideTimes = ref({});

        // PARENT PORTAL
        const myLinkedSwimmers = ref([]);
        const parentMeetEntryTarget = ref(null);
        // Deadline enforcement -- no deadline set means entries are never
        // closed on that basis. A plain comparison is enough here since
        // meet deadlines are days/weeks out, not something that needs
        // live second-by-second re-evaluation while the modal is open.
        const parentEntryDeadlinePassed = computed(() => {
            const deadline = parentMeetEntryTarget.value?.meet?.parent_entry_deadline;
            return deadline ? new Date() > new Date(deadline) : false;
        });
        const parentMeetParticipation = ref('undeclared');
        const parentMeetEntryEvents = ref([]);
        const parentMeetEntries = ref([]); // this parent's swimmer's entries for the open meet

        // SMART IMPORT
        const importState = ref({ status: 'idle', message: '' });
        const importPreview = ref({ detected_type: '', records: [] });
        const importDetectedMeetInfo = ref(null);
        const importColumns = ref([]);
        const hasDraft = ref(false);

        const getLocalTodayStr = () => {
            const tzoffset = (new Date()).getTimezoneOffset() * 60000; 
            return (new Date(Date.now() - tzoffset)).toISOString().split('T')[0];
        };
        const todayStr = ref(getLocalTodayStr());
        const practiceDate = ref(getLocalTodayStr());
        // An app left open overnight rolls over to the new day when you come back to it.
        document.addEventListener('visibilitychange', () => { if (!document.hidden) todayStr.value = getLocalTodayStr(); });

        const filterGroup = ref(''); 
        const workoutsTab = ref('today'); // 'today' | 'upcoming' | 'past'
        const pastRangeStart = ref('');
        const pastRangeEnd = ref('');
        const joinCode = ref(""); 
        const showQRCode = ref(false);
        const showInviteShareMenu = ref(false);
        const athleteShareMenuFor = ref(null);
        const coachRequestPending = ref(false);
        const coachRequestBlockedMessage = ref('');
        const pendingCoachRequests = ref([]);
        const qrCodeDataUrl = ref('');
        const teamPassword = ref(""); 
        const teamLogoUrl = ref("");
        const isUploadingLogo = ref(false);
        const teamColors = ref({ primary: '#0ea5e9', secondary: '#0284c7' });
        const myTeamPlan = ref(null);
        const myTeamSetupCompleted = ref(true);
        const setupTeamName = ref('');
        const setupLocation = ref('');
        const isSavingSetup = ref(false);
        const myTeamSubStatus = ref(null);
        const myTeamTrialEnds = ref(null);
        // Dashboard stat card: isolated from planStatusDisplay's inline
        // calculation so this can be referenced directly without pulling
        // in that whole object. Only meaningful while actually trialing --
        // null otherwise, so the template can decide what to show instead.
        const trialDaysLeft = computed(() => {
            if (myTeamSubStatus.value !== 'trialing' || !myTeamTrialEnds.value) return null;
            return Math.max(0, Math.ceil((new Date(myTeamTrialEnds.value) - new Date()) / 86400000));
        });
        const myTeamCanceledAt = ref(null);

        // THEME — a personal preference, not a team setting. Defaults to
        // "auto" (follow the device's own light/dark setting) unless this
        // specific person has explicitly chosen otherwise. Stored in
        // localStorage per-browser, since a device's own dark mode setting
        // is inherently a device-level thing, not something that should
        // follow a person to a different device. Keyed per logged-in user
        // so a shared family device doesn't leak one person's choice into
        // another's session.
        const themePreference = ref('auto'); // 'auto' | 'light' | 'dark'
        const themeMode = ref('light'); // the actually-applied light/dark value

        function systemPrefersDark() {
            return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        }

        function applyTheme() {
            themeMode.value = themePreference.value === 'auto' ? (systemPrefersDark() ? 'dark' : 'light') : themePreference.value;
            document.documentElement.setAttribute('data-theme', themeMode.value);
        }

        function loadThemePreference() {
            const key = user.value ? `swimatics_theme_${user.value.id}` : 'swimatics_theme_anon';
            themePreference.value = localStorage.getItem(key) || 'auto';
            applyTheme();
        }

        function setThemePreference(pref) {
            themePreference.value = pref;
            const key = user.value ? `swimatics_theme_${user.value.id}` : 'swimatics_theme_anon';
            localStorage.setItem(key, pref);
            applyTheme();
        }

        // Apply immediately on script load (before login) so even the
        // sign-in screen respects the device's dark mode setting, then
        // re-apply once we know who's logged in (their own saved choice
        // may differ from the anonymous default).
        applyTheme();
        if (window.matchMedia) {
            window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
                if (themePreference.value === 'auto') applyTheme();
            });
        }

        const currentWorkoutId = ref(null); 
        const fontSize = ref(22); 
        const printWatermarkPositions = ref([]);
        const calendarWatermarkPositions = ref([]);

        const title = ref(""); 
        const group = ref(""); 
        const start = ref("17:00"); 
        const base = ref("1:30"); 
        const input = ref("");
        const poolType = ref("SCY");
        const defaultStroke = ref("free");
        const workoutVisibility = ref("group");
        const workoutFontSize = ref("auto");

        // Workout translation -- lets a coach translate the workout they
        // wrote into another language (e.g. Spanish for a Spanish-speaking
        // assistant coach) without changing the original. Output shows in a
        // modal; the authored workout is never overwritten.
        const showTranslateModal = ref(false);
        const translateTargetLang = ref('Spanish');
        const translatedWorkout = ref('');
        const isTranslating = ref(false);
        const translateLanguages = ['Spanish', 'Portuguese', 'French', 'Mandarin Chinese', 'Vietnamese', 'Russian', 'Arabic'];

        async function translateWorkout() {
            if (!input.value.trim()) return alert("Write or load a workout first, then translate it.");
            if (isTranslating.value) return;
            isTranslating.value = true;
            translatedWorkout.value = '';
            try {
                const { data: { session } } = await client.auth.getSession();
                // The prompt is deliberately strict about NOT touching the
                // numeric/structural parts -- distances, rep counts, send-off
                // intervals (e.g. "@ 1:30"), times, and stroke abbreviations
                // must stay exactly as written so the workout is still
                // swimmable. Only the words around them get translated.
                const prompt = `Translate this swim practice workout into ${translateTargetLang.value}. Follow these rules exactly:
- Keep ALL numbers, distances, rep/set counts (like "4x100"), send-off intervals (like "@ 1:30"), times, and pace notations EXACTLY as written -- do not translate, convert, or alter them.
- Translate swimming terms correctly using standard swim vocabulary in the target language (e.g. freestyle, backstroke, breaststroke, butterfly, IM, kick, pull, drill, warmup, main set, cooldown, sprint, easy, build, descend).
- Preserve the line-by-line structure and any section headings -- translate the heading text but keep it as a heading on its own line.
- Return ONLY the translated workout text. No preamble, no explanation, no markdown code fences.`;
                const response = await fetch("https://nzrzcbxxqxwktocrmplg.supabase.co/functions/v1/generate-workout", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${session?.access_token || ''}`,
                        "apikey": "sb_publishable_IENWSv_n2kZ1yR2-VmV8ew_pljwvLdt"
                    },
                    body: JSON.stringify({
                        prompt,
                        context: `You are a precise translator specializing in swim coaching terminology. Target language: ${translateTargetLang.value}.`,
                        history: input.value
                    })
                });
                if (!response.ok) throw new Error(`Translation failed (server ${response.status}). Try again in a moment.`);
                const data = await response.json();
                let out = (data.result || '').replace(/```/g, '').trim();
                if (!out) throw new Error("The translation came back empty. Try again.");
                translatedWorkout.value = out;
            } catch (err) {
                alert(err.message);
            } finally {
                isTranslating.value = false;
            }
        }

        function openTranslateModal() {
            if (!input.value.trim()) return alert("Write or load a workout first, then translate it.");
            translatedWorkout.value = '';
            showTranslateModal.value = true;
        }

        async function copyTranslatedWorkout() {
            if (!translatedWorkout.value) return;
            try {
                await navigator.clipboard.writeText(translatedWorkout.value);
                alert("Translation copied to clipboard.");
            } catch (e) {
                alert("Couldn't copy automatically -- select the text and copy manually.");
            }
        }
        
        const cloudWorkouts = ref([]);
        const seasonPlans = ref([]);
        const teamGroupsList = ref([]);
        const staffList = ref([]);
        const newGroupName = ref("");
        const selectedGroupForEdit = ref(null);
        // Lane assignment -- laneAssignments is derived straight from
        // selectedGroupForEdit rather than a separately-synced ref, since
        // lane_assignments already comes through automatically via
        // loadGroups' SELECT * once a group is selected. laneCount stays a
        // real ref (v-model needs one), initialized in openGroupDetails.
        const laneCount = ref(4);
        const isRandomizingLanes = ref(false);
        const laneAssignments = computed(() => selectedGroupForEdit.value ? selectedGroupForEdit.value.lane_assignments : null);
        const importSourceGroup = ref("");
        
        // DRAG AND DROP STATE
        const draggedGroupIndex = ref(null);
        
        const hasPendingInvite = ref(false);
        const isProcessingInvite = ref(false);
        const isCreatingVault = ref(false);
        const vaultSetupName = ref('');
        const vaultSetupLocation = ref('');
        const vaultSetupColors = ref({ primary: '#0ea5e9', secondary: '#0284c7' });
        const vaultSetupPlan = ref('bronze');
        const vaultSetupAnnual = ref(false);

        const planForm = ref({ id: null, title: '', group_name: '', start_date: '', weeks: [] });
        const seasonPlanTab = ref('builder');

        // AI STATE
        const showAiModal = ref(false);
        const aiPrompt = ref("");
        const isAiLoading = ref(false);

        // AI PDF IMPORTER STATE
        const isImportingPdf = ref(false);
        const pdfImportProgress = ref("");

        // ANALYTICS STATE
        const analyticsGroup = ref('');
        const analyticsStartDate = ref('');
        const analyticsEndDate = ref('');

        function resetAnalyticsDates() {
            let d = new Date();
            d.setDate(d.getDate() - 30);
            analyticsStartDate.value = localDateStr(d);
            analyticsEndDate.value = getLocalTodayStr();
        }

        // CURSOR TRACKING
        const cursorPosition = ref(0);

        function updateCursor(e) {
            if(e && e.target) cursorPosition.value = e.target.selectionStart || 0;
        }

        const currentLineText = computed(() => {
            if (!input.value) return "";
            const sub = input.value.substring(0, cursorPosition.value);
            const linesBefore = sub.split('\n');
            const currentLineIndex = linesBefore.length - 1;
            const allLines = input.value.split('\n');
            return allLines[currentLineIndex] || "";
        });

        const unit = computed(() => poolType.value === 'SCY' ? 'y' : 'm');

        // FIX: team_role was read only from the JWT's user_metadata, which is
        // baked in at join time — if an owner promotes/demotes someone else via
        // changeRole(), that person's own session kept showing the old role
        // (and the old permissions) until they logged out and back in.
        // myRoleLive is refreshed from the team_members table (see
        // refreshMyRole/loadStaff and the polling interval below) and takes
        // priority whenever it's available.
        const myRoleLive = ref(null);
        const myRole = computed(() => myRoleLive.value || user.value?.user_metadata?.team_role || 'coach');
        const isParent = computed(() => myRole.value === 'parent');
        const isOffice = computed(() => myRole.value === 'office');
        // Deliberately its own check, not merged into isParent -- isParent
        // gates the regular 1:1 parent<->coach messaging flow, which an
        // athlete must never have access to. Athletes get the same
        // schedule/workout viewing access as parents (checked via
        // isParent || isAthlete in those specific spots) but always route
        // through the separate, mandatory group-chat messaging path.
        const isAthlete = computed(() => myRole.value === 'athlete');

        async function refreshMyRole() {
            if (!myTeam.value || !user.value) return;
            const { data, error } = await client.rpc('get_team_members', { p_team_id: myTeam.value });
            if (!error && data) {
                const me = data.find(m => m.id === user.value.id);
                if (me) myRoleLive.value = me.role;
            }
        }
        const coachName = computed(() => {
            if (!user.value) return "";
            return user.value.user_metadata?.full_name?.split(' ')[0] || user.value.email?.split('@')[0] || "";
        });
        const myTeam = computed(() => user.value?.user_metadata?.team_id || null);

        // MACROCYCLE DYNAMIC ENERGY SYSTEMS
        const selectedGroupSystems = computed(() => {
            if(!planForm.value.group_name) return [];
            const g = teamGroupsList.value.find(x => x.name === planForm.value.group_name);
            return g && g.energy_systems && g.energy_systems.length ? g.energy_systems : ['EN1', 'EN2', 'EN3', 'SP1', 'SP2'];
        });

        watch(() => planForm.value.group_name, () => {
            const sysList = selectedGroupSystems.value;
            planForm.value.weeks.forEach(w => {
                if (!w.systems) w.systems = {};
                sysList.forEach(s => {
                    if(w.systems[s] === undefined) w.systems[s] = null;
                });
            });
        });

        function calculateWeekTotal(week) {
            let total = 0;
            if (week.systems) {
                Object.values(week.systems).forEach(val => {
                    if(val && !isNaN(val)) total += parseInt(val);
                });
            }
            week.targetYards = total;
            return total;
        }

        const activePlanContext = computed(() => {
            if (!group.value || !seasonPlans.value.length || !practiceDate.value) return null;
            const plan = seasonPlans.value.find(p => (p.group_name || "").toUpperCase() === (group.value || "").toUpperCase());
            if (!plan) return null;

            const startDate = new Date(plan.start_date + 'T00:00:00');
            const workoutDate = new Date(practiceDate.value + 'T00:00:00');
            const diffTime = workoutDate - startDate;
            const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24)); // round: DST days are 23 or 25 hours
            
            const currentWeekNum = diffDays < 0 ? 1 : Math.floor(diffDays / 7) + 1;
            const weekData = plan.weeks.find(w => w.weekNum === currentWeekNum) || null;

            return { planTitle: plan.title, weekNum: currentWeekNum, weekData: weekData };
        });

        const directRecipientMatches = computed(() => {
            const q = directRecipientSearch.value.toLowerCase().trim();
            if (!q) return [];
            const results = [];
            const seenParentIds = new Set();

            teamParents.value.forEach(p => {
                const name = (p.name || p.email || '').toLowerCase();
                if (name.includes(q) && !seenParentIds.has(p.id)) {
                    seenParentIds.add(p.id);
                    results.push({ type: 'parent', id: p.id, label: p.name || p.email });
                }
            });

            swimmers.value.forEach(s => {
                const fullName = `${s.first_name || ''} ${s.last_name || ''}`.toLowerCase();
                if (fullName.includes(q)) {
                    (parentLinksBySwimmer.value[s.id] || []).forEach(link => {
                        if (!seenParentIds.has(link.parentUserId)) {
                            seenParentIds.add(link.parentUserId);
                            results.push({ type: 'parent', id: link.parentUserId, label: `${link.name || link.email} (${s.first_name} ${s.last_name}'s parent)` });
                        }
                    });
                    // Only shown if this swimmer has their own athlete account (13+, registered).
                    // Selecting this routes into the mandatory group chat, never a private 1:1.
                    if (s.athlete_user_id) {
                        results.push({ type: 'athlete', id: s.id, label: `${s.first_name} ${s.last_name} (Athlete — parent auto-included)` });
                    }
                }
            });

            return results.slice(0, 8);
        });

        const filteredWorkouts = computed(() => {
            return cloudWorkouts.value.filter(w => filterGroup.value ? w.group === filterGroup.value : true);
        });

        const todaysWorkouts = computed(() => filteredWorkouts.value.filter(w => w.practice_date === todayStr.value));
        const upcomingWorkouts = computed(() => filteredWorkouts.value.filter(w => w.practice_date && w.practice_date > todayStr.value).sort((a,b) => (a.practice_date || "").localeCompare(b.practice_date || ""))); 
        const pastWorkouts = computed(() => filteredWorkouts.value
            .filter(w => !w.practice_date || w.practice_date < todayStr.value)
            .filter(w => pastRangeStart.value ? (w.practice_date && w.practice_date >= pastRangeStart.value) : true)
            .filter(w => pastRangeEnd.value ? (w.practice_date && w.practice_date <= pastRangeEnd.value) : true)
            .sort((a,b) => (b.practice_date || "").localeCompare(a.practice_date || "")));

        function getWeekDateRange(startDateStr, weekIndex) {
            if (!startDateStr) return "";
            const start = new Date(startDateStr + 'T00:00:00');
            start.setDate(start.getDate() + (weekIndex * 7));
            const end = new Date(start);
            end.setDate(end.getDate() + 6);
            const format = (d) => `${d.getMonth()+1}/${d.getDate()}`;
            return `${format(start)} - ${format(end)}`;
        }

        function checkDraft() {
            const draftStr = localStorage.getItem('swimatics_draft');
            if (draftStr) {
                const draft = JSON.parse(draftStr);
                if (draft.input && draft.input.trim() !== "Warmup:\n\nMain Set:\n\n" && draft.input.length > 20) hasDraft.value = true;
                else if (draft.title || draft.group) hasDraft.value = true;
                else hasDraft.value = false;
            } else { hasDraft.value = false; }
        }

        function resumeDraft() {
            const draftStr = localStorage.getItem('swimatics_draft');
            if (draftStr) {
                const draft = JSON.parse(draftStr);
                currentWorkoutId.value = draft.id || null;
                title.value = draft.title || "";
                group.value = draft.group || "";
                practiceDate.value = draft.date || getLocalTodayStr();
                start.value = draft.start || "17:00";
                base.value = draft.base || "1:30";
                poolType.value = draft.poolType || "SCY";
                defaultStroke.value = draft.defaultStroke || "free";
                input.value = draft.input || "Warmup:\n\nMain Set:\n\n";
                workoutVisibility.value = draft.visibility || "group";
                workoutFontSize.value = draft.fontSizeMode || "auto";
                currentView.value = 'editor';
            }
        }

        watch([title, group, practiceDate, start, base, poolType, defaultStroke, input, workoutVisibility, workoutFontSize], () => {
            if (currentView.value === 'setup' || currentView.value === 'editor') {
                const draft = { id: currentWorkoutId.value, title: title.value, group: group.value, date: practiceDate.value, start: start.value, base: base.value, poolType: poolType.value, defaultStroke: defaultStroke.value, input: input.value, visibility: workoutVisibility.value, fontSizeMode: workoutFontSize.value };
                localStorage.setItem('swimatics_draft', JSON.stringify(draft));
                checkDraft();
            }
        }, { deep: true });

        // FIX: force the Google account chooser instead of silently reusing whatever
        // Google session cookie is already active in the browser.
        // FIX: passwords were previously stored and compared as plain text in the
        // `teams.password` column. Hash on the client before it ever leaves the
        // browser, and only ever compare/store the hash from here on.
        // NOTE: this changes the storage format — any team created before this
        // change has a plain-text password in the database and will need its
        // password reset (Staff > Vault Security) once, since a plain-text value
        // will never match a SHA-256 hash again.
        async function sha256Hex(str) {
            const enc = new TextEncoder().encode(str || "");
            const hashBuffer = await crypto.subtle.digest('SHA-256', enc);
            return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
        }

        // Clean return address: origin + path only. Passing window.location.href
        // dragged invite params, stale ?code= / #access_token markers and other
        // query strings into redirectTo, which Supabase can reject against its
        // allowed-redirect list and bounce to the wrong page.
        const signingIn = ref(false);
        const signInError = ref('');
        function authRedirectUrl() {
            return window.location.origin + window.location.pathname;
        }
        async function login(){ 
            if (signingIn.value) return;
            signingIn.value = true;
            signInError.value = '';
            try {
                const { error } = await client.auth.signInWithOAuth({ 
                    provider: 'google', 
                    options: { 
                        redirectTo: authRedirectUrl(),
                        queryParams: { prompt: 'select_account' }
                    }
                });
                if (error) throw error;
            } catch (e) {
                signingIn.value = false;
                signInError.value = (e && e.message) ? e.message : 'Sign-in failed. Please try again.';
            }
        }

        // NEW: one-click switch — signs out of the current Supabase session and
        // immediately re-opens the Google account chooser so a different
        // Google account can be selected without a manual logout-then-login.
        async function switchAccount(){
            localStorage.removeItem('pending_invite_code');
            localStorage.removeItem('pending_invite_key');
            localStorage.removeItem('pending_invite_role');
            await client.auth.signOut();
            await login();
        }

        async function logout(){ 
            localStorage.removeItem('pending_invite_code');
            localStorage.removeItem('pending_invite_key');
            localStorage.removeItem('pending_invite_role');
            await client.auth.signOut(); 
            location.reload(); 
        }

        async function joinTeam(preHashedPassword, roleOverride) {
            const code = (joinCode.value || "").trim().toUpperCase();
            // FIX: invite links carry an already-hashed credential (see copyInviteLink) —
            // only hash here when the coach actually typed a password by hand.
            const pwdToCheck = preHashedPassword !== undefined ? preHashedPassword : await sha256Hex(teamPassword.value);
            const { data } = await client.from('teams').select('id').eq('id', code).eq('password', pwdToCheck);
            if (!data?.length) return alert("Invalid Team Credentials");
            const roleToAssign = roleOverride || (preHashedPassword !== undefined ? 'coach' : 'parent');
            // Routed through join_team_role (not a direct auth.updateUser call) so a
            // team at its plan's staff limit can't silently exceed it.
            const { error } = await client.rpc('join_team_role', { p_team_id: code, p_role: roleToAssign });
            if (error) return alert(error.message);
            localStorage.removeItem('pending_invite_code');
            localStorage.removeItem('pending_invite_key');
            localStorage.removeItem('pending_invite_role');
            localStorage.removeItem('pending_invite_swimmer');
            location.reload();
        }

        // Individualized athlete link -- skips the manual "search your
        // own name" step entirely by calling join_team_as_athlete
        // directly with the specific swimmer id the link was built for.
        async function joinAsAthleteViaLink(teamId, passwordHash, swimmerId) {
            const { error } = await client.rpc('join_team_as_athlete', {
                p_team_id: teamId, p_password_hash: passwordHash, p_swimmer_id: swimmerId
            });
            localStorage.removeItem('pending_invite_code');
            localStorage.removeItem('pending_invite_key');
            localStorage.removeItem('pending_invite_role');
            localStorage.removeItem('pending_invite_swimmer');
            if (error) {
                isProcessingInvite.value = false;
                alert("Error setting up your athlete account: " + error.message);
                return;
            }
            location.reload();
        }

        // Coach invite links no longer grant access immediately -- they
        // create a request an owner/admin has to approve first. This is
        // also what stops a removed or declined coach from silently
        // getting back in with the same old link: request_coach_access
        // reports their existing status instead of creating a new
        // approval every time.
        async function requestCoachAccessViaLink(teamId, passwordHash) {
            const { data, error } = await client.rpc('request_coach_access', { p_team_id: teamId, p_password_hash: passwordHash });
            localStorage.removeItem('pending_invite_code');
            localStorage.removeItem('pending_invite_key');
            localStorage.removeItem('pending_invite_role');
            localStorage.removeItem('pending_invite_swimmer');
            isProcessingInvite.value = false;

            if (error) { alert("Error requesting access: " + error.message); return; }

            if (data === 'already_member') { location.reload(); return; }
            if (data === 'blocked') {
                coachRequestBlockedMessage.value = "This invite link no longer works for your account. Ask your team owner for a fresh invite.";
                return;
            }
            // 'created' or 'already_pending'
            coachRequestPending.value = true;
        }

        // Checks for an outstanding request from a PREVIOUS visit, so
        // simply reopening the app while waiting on approval doesn't
        // accidentally auto-create a brand new vault for this person.
        async function checkMyPendingCoachRequest() {
            const { data } = await client.from('coach_join_requests').select('status').eq('user_id', user.value.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
            if (!data) return false;
            if (data.status === 'pending') { coachRequestPending.value = true; return true; }
            if (data.status === 'denied') { coachRequestBlockedMessage.value = "Your request to join this team was declined. Contact the team owner if you think this is a mistake."; return true; }
            return false;
        }

        async function loadPendingCoachRequests() {
            const { data } = await client.from('coach_join_requests').select('*').eq('team_id', myTeam.value).eq('status', 'pending').order('created_at', { ascending: true });
            pendingCoachRequests.value = data || [];
        }

        async function decideCoachRequest(requestId, approve, email) {
            const verb = approve ? 'approve' : 'deny';
            if (!confirm(`Are you sure you want to ${verb} ${email || 'this person'}${approve ? ' as a coach' : ''}?`)) return;
            const { error } = await client.rpc('decide_coach_request', { p_request_id: requestId, p_approve: approve });
            if (error) { alert("Error: " + error.message); return; }
            loadPendingCoachRequests();
            if (approve) loadStaff();
        }

        // REPLACES the old autoCreateVault. No team is created here at
        // all anymore -- this just validates the setup form and sends
        // the collected info straight into Stripe Checkout. The team
        // itself gets created by the webhook, only once payment (or a
        // trial) actually starts. See stripe-webhook's
        // checkout.session.completed handler.
        async function submitVaultSetupAndCheckout() {
            if (!vaultSetupName.value.trim()) { alert("Please enter a team name."); return; }
            isCreatingVault.value = true;

            const { data: { session } } = await client.auth.getSession();
            if (!session) { isCreatingVault.value = false; return; }

            try {
                const res = await fetch('https://nzrzcbxxqxwktocrmplg.supabase.co/functions/v1/create-checkout-session', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
                    body: JSON.stringify({
                        plan: vaultSetupPlan.value,
                        interval: vaultSetupAnnual.value ? 'annual' : 'monthly',
                        teamName: vaultSetupName.value.trim(),
                        location: vaultSetupLocation.value.trim(),
                        primaryColor: vaultSetupColors.value.primary,
                        secondaryColor: vaultSetupColors.value.secondary
                    })
                });
                const result = await res.json();
                if (result.url) {
                    window.location.href = result.url;
                } else {
                    isCreatingVault.value = false;
                    alert("Error starting checkout: " + (result.error || "Unknown error"));
                }
            } catch (e) {
                isCreatingVault.value = false;
                alert("Error starting checkout: " + e.message);
            }
        }

        // If someone arrived here fresh off the landing page's plan
        // picker, the URL carries ?plan=X&interval=Y -- pick that up
        // once and continue straight into real Stripe checkout instead
        // of just opening to the dashboard.
        async function checkForPendingCheckout() {
            const params = new URLSearchParams(window.location.search);
            const plan = params.get('plan');
            const interval = params.get('interval');
            if (!plan || !interval) return;
            window.history.replaceState({}, document.title, window.location.pathname);

            const { data: { session } } = await client.auth.getSession();
            if (!session) return;

            try {
                const res = await fetch('https://nzrzcbxxqxwktocrmplg.supabase.co/functions/v1/create-checkout-session', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
                    body: JSON.stringify({ plan, interval })
                });
                const result = await res.json();
                if (result.url) {
                    window.location.href = result.url;
                } else {
                    alert('Error starting checkout: ' + (result.error || 'Unknown error'));
                }
            } catch (e) {
                alert('Error starting checkout: ' + e.message);
            }
        }

        // "Manage Billing" in Settings -- sends the owner to Stripe's own
        // hosted portal for upgrades, downgrades, switching monthly/annual,
        // or canceling, without needing any of that built here.
        async function openBillingPortal() {
            const { data: { session } } = await client.auth.getSession();
            if (!session) return;
            try {
                const res = await fetch('https://nzrzcbxxqxwktocrmplg.supabase.co/functions/v1/create-portal-session', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
                });
                const result = await res.json();
                if (result.url) {
                    window.location.href = result.url;
                } else {
                    alert('Error opening billing portal: ' + (result.error || 'Unknown error'));
                }
            } catch (e) {
                alert('Error opening billing portal: ' + e.message);
            }
        }

        async function loadTeamSettings() {
            if(!myTeam.value) return;
            const { data, error } = await client.from('teams').select('logo_url, primary_color, secondary_color, plan, subscription_status, trial_ends_at, canceled_at, name, location, setup_completed').eq('id', myTeam.value).single();
            if (error) console.error("Error loading team settings:", error.message);
            
            if(data) {
                if(data.primary_color) teamColors.value.primary = data.primary_color;
                if(data.secondary_color) teamColors.value.secondary = data.secondary_color;
                if (data.logo_url) { teamLogoUrl.value = data.logo_url; }
                myTeamPlan.value = data.plan;
                myTeamSubStatus.value = data.subscription_status;
                myTeamTrialEnds.value = data.trial_ends_at;
                myTeamCanceledAt.value = data.canceled_at;
                myTeamSetupCompleted.value = data.setup_completed;
                setupTeamName.value = data.name || '';
                setupLocation.value = data.location || '';
            }
        }

        // Finishes the one-time setup page shown after a fresh vault's
        // first successful payment -- name and location are saved here;
        // colors and logo save independently via their own existing
        // functions, reused as-is on this same page.
        async function completeTeamSetup() {
            if (!setupTeamName.value.trim()) return alert("Please enter a team name.");
            isSavingSetup.value = true;
            const { error } = await client.from('teams').update({
                name: setupTeamName.value.trim(),
                location: setupLocation.value.trim() || null,
                setup_completed: true
            }).eq('id', myTeam.value);
            isSavingSetup.value = false;
            if (error) return alert("Error saving your team: " + error.message);
            myTeamSetupCompleted.value = true;
            location.reload();
        }

        async function saveColors() {
            const { error } = await client.rpc('update_team_colors', { 
                p_team_id: myTeam.value, 
                p_primary: teamColors.value.primary, 
                p_secondary: teamColors.value.secondary 
            });
            if(error) alert("Error saving colors: " + error.message);
        }

        async function uploadLogo(event) {
            const file = event.target.files[0];
            if(!file) return;
            isUploadingLogo.value = true;
            
            const fileExt = file.name.split('.').pop();
            const timestamp = new Date().getTime();
            const filePath = `${myTeam.value}-logo-${timestamp}.${fileExt}`;

            const { error: uploadError } = await client.storage.from('logos').upload(filePath, file, { upsert: false });
            
            if(uploadError) { 
                alert("Upload failed: " + uploadError.message); 
                isUploadingLogo.value = false; 
                return; 
            }

            const { data: publicData } = client.storage.from('logos').getPublicUrl(filePath);
            const publicUrl = publicData.publicUrl;

            const { error: dbError } = await client.rpc('update_team_logo', { p_team_id: myTeam.value, p_logo_url: publicUrl });
            
            if(dbError) {
                alert("Error saving logo to database: " + dbError.message);
            } else {
                teamLogoUrl.value = publicUrl;
            }

            isUploadingLogo.value = false;
        }

        async function deleteLogo() {
            if(!confirm("Are you sure you want to remove the team logo?")) return;
            
            const { data } = await client.from('teams').select('logo_url').eq('id', myTeam.value).single();
            if(data && data.logo_url) {
                const urlParts = data.logo_url.split('/');
                const filename = urlParts[urlParts.length - 1];
                await client.storage.from('logos').remove([filename]);
            }
            
            await client.rpc('update_team_logo', { p_team_id: myTeam.value, p_logo_url: null });
            teamLogoUrl.value = "";
        }

        function triggerPdfUpload() { document.getElementById('pdfUpload').click(); }

        async function importPdf(event) {
            const file = event.target.files[0];
            if(!file) return;
            isImportingPdf.value = true;
            pdfImportProgress.value = "Reading PDF...";

            try {
                const pdfjsLib = window['pdfjs-dist/build/pdf'];
                pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
                
                const arrayBuffer = await file.arrayBuffer();
                const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
                
                let fullText = "";
                for (let i = 1; i <= pdf.numPages; i++) {
                    const page = await pdf.getPage(i);
                    const textContent = await page.getTextContent();
                    const pageText = textContent.items.map(item => item.str).join(" ");
                    fullText += `\n--- PAGE ${i} ---\n` + pageText;
                }

                const chunkSize = 10000;
                const chunks = [];
                for (let i = 0; i < fullText.length; i += chunkSize) {
                    chunks.push(fullText.substring(i, i + chunkSize));
                }

                let totalImported = 0;
                const { data: { session } } = await client.auth.getSession();

                for (let i = 0; i < chunks.length; i++) {
                    pdfImportProgress.value = `Analyzing chunk ${i + 1} of ${chunks.length}...`;
                    
                    const response = await fetch("https://nzrzcbxxqxwktocrmplg.supabase.co/functions/v1/generate-workout", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": `Bearer ${session?.access_token || ''}`,
                            "apikey": "sb_publishable_IENWSv_n2kZ1yR2-VmV8ew_pljwvLdt"
                        },
                        body: JSON.stringify({
                            prompt: "Extract all workouts from the provided text into a JSON array. Use exactly these keys: 'title', 'group', 'practice_date' (YYYY-MM-DD), 'pool_type', 'total_yards' (number), 'content' (the actual workout text with line breaks). RETURN EXACTLY AND ONLY A VALID JSON ARRAY. No markdown, no intro text.", 
                            context: "You are a rigid data extractor. Return a JSON array only.", 
                            history: chunks[i]
                        })
                    });

                    if (!response.ok) throw new Error("AI request failed.");
                    const data = await response.json();
                    
                    let cleanJsonStr = data.result.replace(/```json/g, '').replace(/```/g, '').trim();
                    
                    const startIdx = cleanJsonStr.indexOf('[');
                    const endIdx = cleanJsonStr.lastIndexOf(']');
                    if(startIdx !== -1 && endIdx !== -1) {
                        cleanJsonStr = cleanJsonStr.substring(startIdx, endIdx + 1);
                    }

                    let extractedWorkouts = [];
                    try {
                        extractedWorkouts = JSON.parse(cleanJsonStr);
                    } catch(e) {
                        console.log("Chunk didn't return perfect JSON. Skipping chunk.");
                        continue;
                    }

                    if(Array.isArray(extractedWorkouts) && extractedWorkouts.length > 0) {
                        const payloads = extractedWorkouts.map(w => {
                            let safeDate = getLocalTodayStr();
                            if(w.practice_date) {
                                let d = new Date(w.practice_date);
                                if(!isNaN(d.getTime())) safeDate = d.toISOString().split('T')[0];
                            }
                            return {
                                team_id: myTeam.value,
                                title: w.title || 'Imported Workout',
                                group: w.group || '',
                                practice_date: safeDate,
                                pool_type: w.pool_type || 'SCY',
                                total_yards: parseInt(w.total_yards) || 0,
                                content: w.content || '',
                                coach_name: coachName.value,
                                default_stroke: 'free',
                                start: '15:30',
                                base: '1:30'
                            };
                        });
                        
                        const { error } = await client.from("workouts").insert(payloads);
                        if(!error) totalImported += payloads.length;
                    }
                }

                pdfImportProgress.value = totalImported > 0 ? `Success! Saved ${totalImported} workouts.` : "No valid workouts found.";
                setTimeout(() => { isImportingPdf.value = false; pdfImportProgress.value = ""; loadWorkouts(); }, 3000);

            } catch (err) {
                alert("Error importing PDF: " + err.message);
                isImportingPdf.value = false;
                pdfImportProgress.value = "";
            }
        }

        const isSaving = ref(false);
        async function save(){
            if(!title.value || !group.value || !practiceDate.value) return alert("Fill out Title, Group, and Date.");
            if (isSaving.value) return; // guards against a double-tap firing two inserts
            isSaving.value = true;
            try {
            const { data: { user: freshUser } } = await client.auth.getUser();
            const payload = { 
                title: title.value, 
                team_id: myTeam.value, 
                group: group.value, 
                practice_date: practiceDate.value, 
                content: input.value, 
                total_yards: totalYards.value, 
                pool_type: poolType.value, 
                default_stroke: defaultStroke.value,
                start: start.value, 
                base: base.value,
                visibility: workoutVisibility.value,
                font_size: workoutFontSize.value
            };
            // Author fields are set once, so editing doesn't reassign someone else's workout.
            if(!currentWorkoutId.value) { payload.coach_name = coachName.value; payload.created_by = freshUser?.id; }
            
            if(currentWorkoutId.value) {
                const { error } = await client.from("workouts").update(payload).eq('id', currentWorkoutId.value);
                if(error) { alert("Error saving: " + error.message); return; }
            } else {
                const { error } = await client.from("workouts").insert(payload);
                if(error) { alert("Error saving: " + error.message); return; }
            }
            
            localStorage.removeItem('swimatics_draft');
            hasDraft.value = false;
            loadWorkouts(); 
            currentView.value = 'dashboard';
            } catch (e) {
                alert("Error saving: " + e.message);
            } finally {
                isSaving.value = false;
            }
        }

        function startNewWorkout() { 
            currentWorkoutId.value = null; 
            title.value = ""; 
            group.value = ""; 
            practiceDate.value = getLocalTodayStr();
            poolType.value = "SCY"; 
            defaultStroke.value = "free";
            workoutVisibility.value = "group";
            workoutFontSize.value = "auto";
            start.value = "17:00"; 
            base.value = "1:30";
            input.value = "Warmup:\n\nMain Set:\n\n"; 
            currentView.value = 'setup'; 
        }

        function loadWorkout(w){
            currentWorkoutId.value = w.id; 
            title.value = w.title; 
            group.value = w.group; 
            practiceDate.value = w.practice_date || getLocalTodayStr(); 
            poolType.value = w.pool_type || "SCY"; 
            defaultStroke.value = w.default_stroke || "free";
            workoutVisibility.value = w.visibility || "group";
            workoutFontSize.value = w.font_size || "auto";
            start.value = w.start || "17:00"; 
            base.value = w.base || "1:30";
            input.value = w.content; 
            currentView.value = 'editor'; 
        }

        // Measures the sheet's natural, unscaled content height and
        // computes a scale that shrinks it to fit an 8.5x11 page when
        // font size is set to Auto -- never enlarges short workouts,
        // and never shrinks below 0.5x (a long workout past that point
        // prints across two pages rather than becoming illegible).
        async function printWorkoutSheet(workoutToLoad) {
            const cameFromView = currentView.value;
            if (workoutToLoad) loadWorkout(workoutToLoad);
            printTarget.value = 'workout';
            document.documentElement.style.fontSize = '';
            const baseContentFontSize = fontSize.value; // the coach's own slider setting -- restored after printing
            printWatermarkPositions.value = [];
            await nextTick();

            const sheet = document.getElementById('sheet');
            let scale = 1;
            if (workoutFontSize.value === 'auto' && sheet) {
                // Measure at the coach's current base size first, then
                // compute how much to grow or shrink it so the content
                // fills (or fits within) an 8.5x11 page. The sheet's
                // WIDTH stays fixed (8.5in), so growing the font makes
                // text wrap onto more lines and use more vertical space
                // -- it reflows within the page width rather than
                // pushing content off the side.
                //
                // FIX (part 1): #sheet has min-height:11in on-screen (for
                // a realistic preview appearance), which was flooring
                // this scrollHeight measurement at a full page's worth.
                //
                // FIX (part 2, the real root cause): #sheet is
                // display:none by default -- the only CSS rule that
                // makes it visible (.print-page.print-active) lives
                // inside @media print, so at this exact measurement
                // moment (on-screen, before window.print() runs) the
                // element is STILL display:none, meaning scrollHeight
                // was always exactly 0. That made naturalHeight always
                // 0, so targetHeight / naturalHeight was a division by
                // zero (Infinity), which Math.min(2.5, ...) always
                // clamped to the maximum 2.5x scale -- completely
                // regardless of how long or short the actual workout
                // was. This is why "auto" was producing wildly oversized
                // text and many extra pages no matter what.
                //
                // FIX (continued): making it measurable wasn't enough on
                // its own -- the measurement conditions still didn't
                // match the true print conditions in two more ways:
                //   1. #sheet keeps its 0.5in padding here (the
                //      padding:0 override only applies inside @media
                //      print), so naturalHeight was counting ~1in of
                //      padding that won't exist during the real print.
                //   2. #sheet is width:8.5in here, but during actual
                //      print width:100% applies instead, which -- inside
                //      an @page-margin-reduced content box -- is really
                //      7.5in, not 8.5in. Text wraps differently at a
                //      narrower width, which changes how tall the
                //      content actually is, independent of anything
                //      else here.
                // Both are now set to match true print conditions before
                // measuring, and targetHeight is the real printable
                // area (11in page minus 0.5in top + 0.5in bottom @page
                // margin = 10in), not the full page height.
                sheet.style.minHeight = '0';
                sheet.style.padding = '0';
                sheet.style.width = '7.5in';
                sheet.style.display = 'block';
                sheet.style.position = 'fixed';
                sheet.style.top = '-99999px';
                sheet.style.left = '-99999px';
                const naturalHeight = sheet.scrollHeight;
                sheet.style.minHeight = '';
                sheet.style.padding = '';
                sheet.style.width = '';
                sheet.style.display = 'none';
                sheet.style.position = 'relative';
                sheet.style.top = '';
                sheet.style.left = '';
                const targetHeight = 10 * 96; // true printable height within the @page margins, not the full 11in page
                scale = naturalHeight > 0 ? Math.max(0.5, Math.min(2.5, targetHeight / naturalHeight)) : 1;
            } else if (workoutFontSize.value !== 'auto') {
                scale = workoutFontSize.value === 'small' ? 0.85 : workoutFontSize.value === 'large' ? 1.15 : 1;
            }

            // Scale BOTH systems that control this sheet's text size:
            // the root font-size affects the Tailwind rem-based header
            // (title, date, yardage total), and fontSize itself is the
            // separate ref that actually drives every set/rep/time line
            // via its own inline style -- adjusting only one of these
            // (as an earlier version of this function did) left the
            // other completely unscaled.
            document.documentElement.style.fontSize = (16 * scale) + 'px';
            fontSize.value = Math.round(baseContentFontSize * scale);
            await nextTick();

            // Determine how many printed pages this will span, and give
            // each one its own centered watermark -- position: fixed
            // repeating reliably across printed pages is inconsistent
            // across browsers, so instead this computes exact
            // pixel offsets and places one watermark per page directly.
            //
            // FIX: same root cause as the scale measurement above -- the
            // sheet is still display:none here (window.print() hasn't
            // run yet, and that's the only thing that makes it visible),
            // so scrollHeight was always reading 0, which made numPages
            // always compute to exactly 1 no matter how long the
            // workout actually was. Any team with a logo configured
            // would silently get a watermark only on the first printed
            // page. Same off-screen-but-measurable technique as the
            // scale calculation above, including matching padding/width
            // to true print conditions and using the real per-page
            // printable height (10in, not the full 11in page) -- all
            // restored to their exact original state afterward.
            if (sheet && teamLogoUrl.value) {
                const pageHeightPx = 10 * 96;
                sheet.style.padding = '0';
                sheet.style.width = '7.5in';
                sheet.style.display = 'block';
                sheet.style.position = 'fixed';
                sheet.style.top = '-99999px';
                sheet.style.left = '-99999px';
                const finalHeight = sheet.scrollHeight;
                sheet.style.padding = '';
                sheet.style.width = '';
                sheet.style.display = 'none';
                sheet.style.position = 'relative';
                sheet.style.top = '';
                sheet.style.left = '';
                const numPages = Math.max(1, Math.ceil(finalHeight / pageHeightPx));
                printWatermarkPositions.value = Array.from({ length: numPages }, (_, i) => (i * pageHeightPx) + (pageHeightPx / 2));
                await nextTick();
            }

            // One-page guarantee: text scaling stops at a floor and graphics
            // (the tree) don't scale with fonts, so shrink the whole sheet
            // if it is still taller than one printable page.
            if (sheet && ((workoutFontSize.value === 'auto' && sheet.querySelector('[data-tree]')) || sheet.querySelector('[data-newyear]'))) {
                const isNewYear = !!sheet.querySelector('[data-newyear]');
                const pageHeightPx = (isNewYear ? 10.5 : 10) * 96;
                const before = sheet.style.cssText;
                Object.assign(sheet.style, { minHeight: '0', padding: '0', width: isNewYear ? '8in' : '7.5in', display: 'block', position: 'fixed', top: '-99999px', left: '-99999px' });
                const height = sheet.scrollHeight;
                sheet.style.cssText = before;
                // The New Year sheet is meant to fill the page, so it gets less slack.
                const fit = isNewYear ? 0.99 : 0.96;
                if (height > pageHeightPx * fit) {
                    const zoom = (pageHeightPx * fit) / height;
                    sheet.style.zoom = zoom;
                    if (printWatermarkPositions.value.length) {
                        printWatermarkPositions.value = [pageHeightPx / 2 / zoom];
                        await nextTick();
                    }
                }
            }

            // Browsers use document.title as the suggested filename/title
            // when saving a print job as PDF -- without this, every single
            // workout saved as PDF was titled "Swimatics - Coach Access
            // Portal" (the app's own page title) regardless of which
            // workout it actually was. Swapped in right before printing,
            // restored right after, matching the same before/after
            // cleanup pattern already used for font size and watermarks
            // just above.
            const originalDocTitle = document.title;
            if (title.value) document.title = title.value;

            window.print();
            if (sheet) sheet.style.zoom = '';
            document.title = originalDocTitle;
            document.documentElement.style.fontSize = '';
            fontSize.value = baseContentFontSize;
            printWatermarkPositions.value = [];
            if (workoutToLoad && cameFromView !== 'editor') currentView.value = cameFromView;
        }

        // Requests landscape orientation specifically for the calendar
        // print job -- @page rules apply document-wide, so this can't
        // just be a static CSS rule alongside the workout sheet's
        // portrait one. Instead, a print-only stylesheet is inserted
        // right before printing and removed right after, so it only
        // affects this one print job and never leaks into printing a
        // workout afterward.
        async function printCalendarSheet() {
            printTarget.value = 'calendar';
            await nextTick();

            const orientationStyle = document.createElement('style');
            orientationStyle.id = 'calendar-print-orientation';
            orientationStyle.textContent = '@media print { @page { size: landscape; margin: 0.5in; } }';
            document.head.appendChild(orientationStyle);

            // Center a watermark on EVERY printed page, not just the first.
            // A single position:fixed watermark only renders once in print;
            // instead we measure the sheet's rendered height and drop one
            // centered watermark per page. Landscape Letter with 0.5in
            // margins gives an 8in-tall printable area (~768px at 96dpi).
            const calSheet = document.getElementById('calendarSheet');
            if (calSheet && teamLogoUrl.value) {
                const pageHeightPx = 8 * 96; // landscape Letter height minus margins
                const prevDisplay = calSheet.style.display;
                calSheet.style.display = 'block';
                const finalHeight = calSheet.scrollHeight;
                calSheet.style.display = prevDisplay;
                const numPages = Math.max(1, Math.ceil(finalHeight / pageHeightPx));
                calendarWatermarkPositions.value = Array.from({ length: numPages }, (_, i) => (i * pageHeightPx) + (pageHeightPx / 2));
                await nextTick();
            }

            window.print();

            document.getElementById('calendar-print-orientation')?.remove();
            calendarWatermarkPositions.value = [];
        }

        function discardDraft() { 
            localStorage.removeItem('swimatics_draft');
            hasDraft.value = false;
            currentWorkoutId.value = null; 
            currentView.value = 'dashboard'; 
        }

        async function deleteWorkout(id) {
            if(confirm("Permanently delete this workout?")) { 
                const { error } = await client.from("workouts").delete().eq('id', id); 
                if (error) alert("Error deleting: " + error.message);
                loadWorkouts(); 
            }
        }

        async function loadWorkouts(){
            const { data, error } = await client.from("workouts").select("*").eq('team_id', myTeam.value).order('practice_date', {ascending: false});
            if (error) console.error("Error loading workouts:", error.message);
            cloudWorkouts.value = data || [];
        }

        async function loadGroups() {
            const { data, error } = await client.from("team_groups").select("*").eq('team_id', myTeam.value).order('sort_order', {ascending: true}).order('name', {ascending: true});
            if (error) console.error("Error loading groups:", error.message);
            // Postgres 'time' columns come back as "HH:MM:SS" -- an
            // <input type="time"> strictly expects "HH:MM" and can
            // silently fail to bind/update if given seconds too.
            teamGroupsList.value = (data || []).map(g => ({
                ...g,
                practice_start_time: g.practice_start_time ? g.practice_start_time.slice(0, 5) : g.practice_start_time
            }));
        }

        async function updateGroupStartTime(group) {
            const { error } = await client.from('team_groups').update({ practice_start_time: group.practice_start_time || null }).eq('id', group.id);
            if(error) alert("Error saving practice time: " + error.message);
        }

        // Custom wheel time picker -- replaces the native <input type="time">
        // so the picking experience is consistent across every browser.
        // This matters specifically because DESKTOP SAFARI renders
        // <input type="time"> as an inert plain text box with no picker at
        // all -- clicking it does nothing -- so every native time field was
        // unusable there. This wheel works with mouse and touch alike.
        // Generalized to serve any time field: openTimeWheelGeneric is given
        // a unique key (so only one picker shows at a time), the current
        // "HH:MM" value, and a callback that receives the newly chosen
        // "HH:MM" -- the caller decides what to do with it (set a ref, update
        // a draft field, save to the DB, etc.).
        const showTimeWheelFor = ref(null);
        const wheelHour = ref(5);
        const wheelMinute = ref(0);
        const wheelAmPm = ref('PM');
        const wheelOnConfirm = ref(null);

        function formatTime12h(time24) {
            if (!time24) return 'Not Set';
            const [h, m] = time24.split(':').map(Number);
            const ap = h >= 12 ? 'PM' : 'AM';
            const h12 = h % 12 === 0 ? 12 : h % 12;
            return `${h12}:${String(m).padStart(2, '0')} ${ap}`;
        }

        // Seed the three wheels from an existing "HH:MM" (or a 5 PM default).
        function seedWheelFromValue(time24) {
            if (time24) {
                const [h, m] = time24.split(':').map(Number);
                wheelAmPm.value = h >= 12 ? 'PM' : 'AM';
                wheelHour.value = h % 12 === 0 ? 12 : h % 12;
                wheelMinute.value = Math.min(55, Math.round(m / 5) * 5);
            } else {
                wheelHour.value = 5; wheelMinute.value = 0; wheelAmPm.value = 'PM';
            }
        }

        // Assemble the three wheels back into a 24-hour "HH:MM" string.
        function wheelValue24() {
            let h24 = wheelHour.value % 12;
            if (wheelAmPm.value === 'PM') h24 += 12;
            return `${String(h24).padStart(2, '0')}:${String(wheelMinute.value).padStart(2, '0')}`;
        }

        // Generic opener: key identifies which field's picker is showing,
        // onConfirm receives the chosen "HH:MM".
        function openTimeWheelGeneric(key, currentValue, onConfirm) {
            seedWheelFromValue(currentValue);
            wheelOnConfirm.value = onConfirm;
            showTimeWheelFor.value = key;
        }

        function confirmTimeWheelGeneric() {
            if (wheelOnConfirm.value) wheelOnConfirm.value(wheelValue24());
            wheelOnConfirm.value = null;
            showTimeWheelFor.value = null;
        }

        // Original group-practice-time entry points, kept working by
        // delegating to the generic version.
        function openTimeWheel(group) {
            openTimeWheelGeneric(group.id, group.practice_start_time, (val) => {
                group.practice_start_time = val;
                updateGroupStartTime(group);
            });
        }

        function closeTimeWheel() {
            wheelOnConfirm.value = null;
            showTimeWheelFor.value = null;
        }

        function confirmTimeWheel(group) {
            // Retained for any existing callers, but the generic confirm now
            // does the work via the callback set in openTimeWheel.
            confirmTimeWheelGeneric();
        }

        const isAddingGroup = ref(false);
        async function addGroup() {
            if(!newGroupName.value.trim()) return;
            if (isAddingGroup.value) return;
            isAddingGroup.value = true;
            try {
            const nameStr = newGroupName.value.trim().toUpperCase();
            const defaultSystems = ["EN1", "EN2", "EN3", "SP1", "SP2"];
            
            const { error } = await client.from("team_groups").insert({ 
                team_id: myTeam.value, 
                name: nameStr, 
                energy_systems: defaultSystems,
                system_aliases: {},
                sort_order: teamGroupsList.value.length
            });
            if(error) {
                if(error.code === '23505') alert("This group already exists.");
                else alert("Error adding group: " + error.message);
            } else { 
                newGroupName.value = ""; 
                loadGroups(); 
            }
            } finally {
                isAddingGroup.value = false;
            }
        }

        async function deleteGroup(id) {
            if(confirm("Delete this group? Past workouts are safe, but it will vanish from menus.")) {
                await client.from("team_groups").delete().eq('id', id); 
                loadGroups();
            }
        }

        // Randomizes this group's swimmers across the given number of
        // lanes and saves the result -- it stays exactly as assigned until
        // the coach clicks Randomize again, not re-shuffled on every visit.
        // mode 'all' assigns every swimmer in the group; mode 'attendance'
        // only assigns swimmers marked present for today, so anyone absent
        // or not marked in isn't given a lane.
        async function randomizeLanes(mode = 'all') {
            if (!selectedGroupForEdit.value || selectedGroupForEdit.value.id === null) return;
            if (!laneCount.value || laneCount.value < 1) return alert("Enter at least 1 lane.");
            if (isRandomizingLanes.value) return;
            isRandomizingLanes.value = true;
            try {
                let groupSwimmers = swimmers.value.filter(s => s.group_name === selectedGroupForEdit.value.name);
                if (!groupSwimmers.length) return alert("No swimmers in this group to assign.");

                if (mode === 'attendance') {
                    // Pull today's attendance for these swimmers and keep only
                    // the ones marked present. Someone absent, excused, or not
                    // marked at all simply isn't given a lane.
                    // Match attendance's own stored date exactly -- it saves
                    // practice_date using this same tz-offset-adjusted local
                    // date, so computing "today" any other way risks a
                    // mismatch that would find zero present swimmers.
                    const tzoffset = (new Date()).getTimezoneOffset() * 60000;
                    const today = (new Date(Date.now() - tzoffset)).toISOString().split('T')[0];
                    const ids = groupSwimmers.map(s => s.id);
                    const { data: att, error: attErr } = await client.from("attendance")
                        .select("swimmer_id, status")
                        .eq('team_id', myTeam.value)
                        .eq('practice_date', today)
                        .in('swimmer_id', ids);
                    if (attErr) return alert("Error checking attendance: " + attErr.message);
                    const presentIds = new Set((att || []).filter(r => r.status === 'present').map(r => r.swimmer_id));
                    groupSwimmers = groupSwimmers.filter(s => presentIds.has(s.id));
                    if (!groupSwimmers.length) return alert("No swimmers are marked present today for this group. Take attendance first, or use Assign All.");
                }

                // Fisher-Yates shuffle -- a genuinely unbiased randomization,
                // not just Array.sort(() => Math.random() - 0.5) which skews.
                const shuffled = groupSwimmers.map(s => s.id);
                for (let i = shuffled.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
                }

                // Round-robin deal across lanes for as even a split as possible.
                const lanes = {};
                for (let i = 1; i <= laneCount.value; i++) lanes[i] = [];
                shuffled.forEach((swimmerId, idx) => {
                    const laneNum = (idx % laneCount.value) + 1;
                    lanes[laneNum].push(swimmerId);
                });

                const newAssignment = { num_lanes: laneCount.value, lanes, updated_at: new Date().toISOString(), mode };
                const { error } = await client.from("team_groups").update({ lane_assignments: newAssignment }).eq('id', selectedGroupForEdit.value.id);
                if (error) return alert("Error saving lane assignment: " + error.message);

                // Update locally so the UI reflects it immediately, and keep
                // teamGroupsList in sync so it's still correct if the coach
                // navigates back to Groups and into this group again.
                selectedGroupForEdit.value.lane_assignments = newAssignment;
                const idx = teamGroupsList.value.findIndex(g => g.id === selectedGroupForEdit.value.id);
                if (idx !== -1) teamGroupsList.value[idx].lane_assignments = newAssignment;
            } finally {
                isRandomizingLanes.value = false;
            }
        }

        async function openGroupDetails(g) {
            selectedGroupForEdit.value = g;
            groupDetailTab.value = 'swimmers';
            groupDetailAttendanceOnly.value = false;
            currentView.value = 'group-details';
            laneCount.value = (g.lane_assignments && g.lane_assignments.num_lanes) || 4;
            if (g.id !== null) {
                attendanceMarkGroup.value = g.name;
                attendanceGroupFilter.value = g.name;
                isPageLoading.value = true;
                try {
                    await Promise.all([loadAttendanceForDate(), loadAttendanceSummary(g.name)]);
                } finally {
                    isPageLoading.value = false;
                }
            }
        }

        // Entry point from the Attendance page specifically -- lands
        // directly on Attendance content, and groupDetailAttendanceOnly
        // keeps Swimmers/Settings genuinely unreachable from this path,
        // not just un-defaulted-to.
        async function openGroupDetailsForAttendance(g) {
            selectedGroupForEdit.value = g;
            groupDetailTab.value = 'attendance';
            groupDetailAttendanceOnly.value = true;
            currentView.value = 'group-details';
            if (g.id !== null) {
                attendanceMarkGroup.value = g.name;
                attendanceGroupFilter.value = g.name;
                isPageLoading.value = true;
                try {
                    await Promise.all([loadAttendanceForDate(), loadAttendanceSummary(g.name)]);
                } finally {
                    isPageLoading.value = false;
                }
            }
        }

        // DRAG AND DROP ENGINE FOR GROUPS
        function dragStart(index) {
            draggedGroupIndex.value = index;
        }

        async function drop(index) {
            if (draggedGroupIndex.value === null || draggedGroupIndex.value === index) return;
            
            const draggedItem = teamGroupsList.value[draggedGroupIndex.value];
            teamGroupsList.value.splice(draggedGroupIndex.value, 1);
            teamGroupsList.value.splice(index, 0, draggedItem);
            
            teamGroupsList.value.forEach((g, i) => {
                g.sort_order = i;
            });

            const payload = teamGroupsList.value.map(g => ({ id: g.id, sort_order: g.sort_order }));
            const { error } = await client.rpc('update_group_orders', { p_orders: payload });
            if(error) console.error("Error saving new group order:", error);
            
            draggedGroupIndex.value = null;
        }

        // GROUP ENERGY SYSTEM MANAGEMENT
        async function addEnergySystem(group, event) {
            const newSys = event.target.value.trim().toUpperCase();
            if(newSys && (!group.energy_systems || !group.energy_systems.includes(newSys))) {
                if(!group.energy_systems) group.energy_systems = [];
                group.energy_systems.push(newSys);
                await saveGroupSystems(group);
                event.target.value = "";
            }
        }

        async function removeEnergySystem(group, idx) {
            group.energy_systems.splice(idx, 1);
            await saveGroupSystems(group);
        }

        async function saveGroupSystems(group) {
            const { error } = await client.rpc('update_group_systems', { 
                p_group_id: group.id, 
                p_systems: group.energy_systems 
            });
            if(error) alert("Error saving systems: " + error.message);
        }

        // ALIAS ENGINE (NICKNAMES)
        async function addAlias(group, sys, event) {
            const newAlias = event.target.value.trim();
            if(newAlias) {
                if(!group.system_aliases) group.system_aliases = {};
                if(!group.system_aliases[sys]) group.system_aliases[sys] = [];
                
                if(!group.system_aliases[sys].includes(newAlias)) {
                    group.system_aliases[sys].push(newAlias);
                    await saveGroupAliases(group);
                }
                event.target.value = "";
            }
        }

        async function removeAlias(group, sys, idx) {
            if(group.system_aliases && group.system_aliases[sys]) {
                group.system_aliases[sys].splice(idx, 1);
                await saveGroupAliases(group);
            }
        }

        async function saveGroupAliases(group) {
            const { error } = await client.rpc('update_group_aliases', { 
                p_group_id: group.id, 
                p_aliases: group.system_aliases || {} 
            });
            if(error) alert("Error saving aliases: " + error.message);
        }

        // QUICK IMPORT ENGINE FOR ALIASES
        async function importSystemsAndAliases(targetGroup) {
            if (!importSourceGroup.value) return alert("Select a group to copy from.");
            
            const source = teamGroupsList.value.find(g => g.id === importSourceGroup.value);
            if (!source) return;

            if (confirm(`Overwrite ${targetGroup.name}'s systems and nicknames with ${source.name}'s?`)) {
                targetGroup.energy_systems = source.energy_systems ? [...source.energy_systems] : ["EN1", "EN2", "EN3", "SP1", "SP2"];
                targetGroup.system_aliases = source.system_aliases ? JSON.parse(JSON.stringify(source.system_aliases)) : {};
                
                await saveGroupSystems(targetGroup);
                await saveGroupAliases(targetGroup);
                
                alert("Systems and Nicknames imported successfully!");
                importSourceGroup.value = ""; 
            }
        }

        // HELPER TO IDENTIFY ENERGY SYSTEM FROM TEXT USING ALIASES
        function getEnergySystem(txt, groupName) {
            if(!txt || !groupName) return null;
            const g = teamGroupsList.value.find(x => x.name === groupName);
            if(!g || !g.energy_systems) return null;

            let t = txt.toLowerCase().replace(/[^a-z0-9]/g, ''); 

            for (let sys of g.energy_systems) {
                if (t.includes(sys.toLowerCase().replace(/[^a-z0-9]/g, ''))) return sys;

                let aliases = g.system_aliases ? g.system_aliases[sys] : [];
                if (aliases) {
                    for (let alias of aliases) {
                        if (t.includes(alias.toLowerCase().replace(/[^a-z0-9]/g, ''))) return sys;
                    }
                }
            }
            return null;
        }

        // SEASON PLANS
        async function loadSeasonPlans() {
            const { data, error } = await client.from("season_plans").select("*").eq('team_id', myTeam.value).order('start_date', {ascending: false});
            if (error) console.error("Error loading season plans:", error.message);
            seasonPlans.value = data || [];
        }

        function startNewPlan() {
            planForm.value = { id: null, title: '', group_name: '', start_date: getLocalTodayStr(), weeks: [] };
            seasonPlanTab.value = 'builder';
            currentView.value = 'plan-builder';
        }

        function editPlan(plan) {
            planForm.value = JSON.parse(JSON.stringify(plan)); 
            seasonPlanTab.value = 'builder';
            currentView.value = 'plan-builder';
        }

        async function deletePlan(id) {
            if(confirm("Are you sure you want to permanently delete this Macrocycle?")) {
                await client.from("season_plans").delete().eq('id', id);
                loadSeasonPlans();
                currentView.value = 'season-planning';
            }
        }

        function addWeek() { 
            let sysObj = {};
            selectedGroupSystems.value.forEach(s => sysObj[s] = null);
            planForm.value.weeks.push({ weekNum: planForm.value.weeks.length + 1, focus: '', meet: '', systems: sysObj, targetYards: 0 }); 
        }

        async function savePlan() {
            if(!planForm.value.title || !planForm.value.group_name || !planForm.value.start_date) return alert("Fill out Title, Group, and Start Date.");
            
            planForm.value.weeks.forEach((w, index) => {
                w.weekNum = index + 1;
                w.targetYards = calculateWeekTotal(w);
            });

            const payload = { title: planForm.value.title, team_id: myTeam.value, group_name: planForm.value.group_name.toUpperCase(), start_date: planForm.value.start_date, weeks: planForm.value.weeks };
            const { error } = planForm.value.id
                ? await client.from("season_plans").update(payload).eq('id', planForm.value.id)
                : await client.from("season_plans").insert(payload);
            if (error) return alert("Error saving plan: " + error.message);
            
            alert("Macrocycle Saved!"); 
            loadSeasonPlans(); 
            currentView.value = 'season-planning';
        }

        async function loadStaff() {
            const { data, error } = await client.rpc('get_team_members', { p_team_id: myTeam.value });
            if (error) console.error("Error loading team members:", error.message);
            staffList.value = data || [];
            // FIX: reuse this fetch to keep myRoleLive in sync too.
            if (user.value) {
                const me = (data || []).find(m => m.id === user.value.id);
                if (me) myRoleLive.value = me.role;
            }
        }

        async function removeStaff(id, name) {
            if(confirm(`Remove ${name} from the team? They will immediately lose access.`)) {
                const { error } = await client.rpc('remove_team_member', { target_user_id: id, p_team_id: myTeam.value });
                if(error) alert("Error: " + error.message);
                else { alert(`${name} removed.`); loadStaff(); }
            }
        }

        async function changeRole(id, name, newRole, oldRole) {
            const rank = { parent: 0, office: 1, coach: 2, admin: 3, owner: 4 };
            const isDemotion = oldRole && rank[newRole] !== undefined && rank[oldRole] !== undefined && rank[newRole] < rank[oldRole];
            const message = isDemotion
                ? `Are you sure you want to demote ${name} from ${oldRole.toUpperCase()} to ${newRole.toUpperCase()}? They'll immediately lose any access the old role had.`
                : `Update ${name} to ${newRole.toUpperCase()}?`;
            if(confirm(message)) {
                const { error } = await client.rpc('change_team_role', { target_user_id: id, p_team_id: myTeam.value, new_role: newRole });
                if(error) alert("Error: " + error.message);
                else loadStaff();
            }
        }

        // ============================================================
        // ACCOUNTS — search every account on the team and promote a
        // parent to coach (or demote back), reusing the same
        // change_team_role RPC the Staff page already uses.
        // ============================================================
        async function loadAccounts() {
            const { data, error } = await client.rpc('get_team_members', { p_team_id: myTeam.value });
            if (error) console.error("Error loading team members:", error.message);
            accountsList.value = data || [];
        }

        // ============================================================
        // FAMILY ACCOUNT DETAILS -- emergency contact, phone/email,
        // registration date, and a plain "paid until" date (no
        // automatic overdue/red styling -- payments aren't live yet,
        // this is just a record office staff can keep updated by hand).
        // ============================================================
        async function loadFamilyAccounts() {
            const { data, error } = await client.from('family_accounts').select('*').eq('team_id', myTeam.value);
            if (error) console.error("Error loading family accounts:", error.message);
            const map = {};
            (data || []).forEach(row => { map[row.parent_user_id] = row; });
            familyAccountsMap.value = map;
        }

        async function toggleAccountExpand(acc) {
            if (expandedAccountId.value === acc.id) { expandedAccountId.value = null; return; }
            expandedAccountId.value = acc.id;
            if (!swimmers.value.length) await loadSwimmers();
            await loadAccountSwimmers(acc.id);
            if (!familyAccountsMap.value[acc.id]) {
                familyAccountsMap.value = { ...familyAccountsMap.value, [acc.id]: {
                    parent_user_id: acc.id, team_id: myTeam.value,
                    emergency_contact_name: '', emergency_contact_phone: '',
                    phone: '', contact_email: '', registration_date: '', paid_until: ''
                }};
            }
        }

        async function loadAccountSwimmers(parentUserId) {
            const { data: links } = await client.from('parent_links').select('swimmer_id').eq('parent_user_id', parentUserId);
            const swimmerIds = (links || []).map(l => l.swimmer_id);
            if (!swimmerIds.length) { accountSwimmersMap.value = { ...accountSwimmersMap.value, [parentUserId]: [] }; return; }
            const { data } = await client.from('swimmers').select('*').in('id', swimmerIds).order('last_name', { ascending: true });
            accountSwimmersMap.value = { ...accountSwimmersMap.value, [parentUserId]: data || [] };
        }

        function unlinkedSwimmersFor(parentUserId) {
            const linkedIds = new Set((accountSwimmersMap.value[parentUserId] || []).map(s => s.id));
            return swimmers.value.filter(s => !linkedIds.has(s.id));
        }

        async function saveFamilyAccount(parentUserId) {
            const fa = familyAccountsMap.value[parentUserId];
            const { error } = await client.from('family_accounts').upsert({
                team_id: myTeam.value,
                parent_user_id: parentUserId,
                emergency_contact_name: fa.emergency_contact_name || null,
                emergency_contact_phone: fa.emergency_contact_phone || null,
                phone: fa.phone || null,
                contact_email: fa.contact_email || null,
                registration_date: fa.registration_date || null,
                paid_until: fa.paid_until || null
            }, { onConflict: 'team_id,parent_user_id' });
            if (error) alert("Error saving account details: " + error.message);
        }

        async function updateSwimmerDetails(swimmer) {
            const { error } = await client.from('swimmers').update({
                birthdate: swimmer.birthdate || null,
                usa_swimming_number: swimmer.usa_swimming_number || null,
                gender: swimmer.gender || null
            }).eq('id', swimmer.id);
            if (error) alert("Error saving swimmer details: " + error.message);
        }

        async function addSwimmerToAccount(parentUserId) {
            if (!swimmerToAddId.value) return;
            // team_id is required: the parent_links RLS policy authorizes
            // the insert via is_team_coach(team_id), which reads the row's
            // own team_id column. Omitting it leaves that column null, the
            // policy check fails, and the insert is rejected even when the
            // user genuinely is the team's owner/coach.
            const { error } = await client.from('parent_links').insert({ team_id: myTeam.value, parent_user_id: parentUserId, swimmer_id: swimmerToAddId.value });
            if (error) { alert("Error linking swimmer: " + error.message); return; }
            swimmerToAddId.value = '';
            loadAccountSwimmers(parentUserId);
        }

        async function removeSwimmerFromAccount(parentUserId, swimmerId) {
            if (!confirm("Remove this swimmer from the account? This doesn't delete the swimmer, just unlinks them from this family.")) return;
            const { error } = await client.from('parent_links').delete().eq('parent_user_id', parentUserId).eq('swimmer_id', swimmerId);
            if (error) { alert("Error unlinking swimmer: " + error.message); return; }
            loadAccountSwimmers(parentUserId);
        }

        // "In Good Standing" (green) vs "Balance Due" (red) -- based on
        // whichever linked family has a paid_until date set. A swimmer
        // with no linked family, or a family with no paid_until entered
        // yet, shows no badge at all rather than defaulting to either
        // color -- there's nothing to judge yet.
        function paymentStatusForSwimmer(swimmerId) {
            const links = parentLinksBySwimmer.value[swimmerId] || [];
            for (const link of links) {
                const fa = familyAccountsMap.value[link.parentUserId];
                if (fa && fa.paid_until) {
                    return fa.paid_until >= getLocalTodayStr() ? 'good' : 'due';
                }
            }
            return null;
        }

        function paymentStatusForAccount(parentUserId) {
            const fa = familyAccountsMap.value[parentUserId];
            if (!fa || !fa.paid_until) return null;
            return fa.paid_until >= getLocalTodayStr() ? 'good' : 'due';
        }

        async function openSwimmerProfile(swimmer) {
            showSwimmerProfileFor.value = swimmer;
            if (!Object.keys(familyAccountsMap.value).length) await loadFamilyAccounts();
            loadSwimmerTopTimes(swimmer.id);
        }

        function closeSwimmerProfile() {
            showSwimmerProfileFor.value = null;
        }

        // Staff page only ever shows non-parent members. Demoting someone
        // back to 'parent' removes them from here the same way promoting
        // a parent removes them from Accounts -- staffList itself still
        // holds everyone (get_team_members returns the whole roster),
        // this just filters what's displayed.
        const visibleStaffList = computed(() => staffList.value.filter(m => m.role !== 'parent'));

        const filteredAccounts = computed(() => {
            // Accounts only ever shows unpromoted parent accounts -- as
            // soon as someone is promoted to coach or office staff,
            // their role changes and they naturally disappear from here
            // (loadAccounts() re-fetches after every promote/demote) and
            // show up on the Staff page instead.
            const parentsOnly = accountsList.value.filter(a => a.role === 'parent');
            const q = accountSearchQuery.value.toLowerCase().trim();
            if(!q) return parentsOnly;
            return parentsOnly.filter(a => (a.name||'').toLowerCase().includes(q) || (a.email||'').toLowerCase().includes(q));
        });

        async function promoteToCoach(id, name) {
            if(!confirm(`Promote ${name} to Coach? They'll get full coach access.`)) return;
            const { error } = await client.rpc('change_team_role', { target_user_id: id, p_team_id: myTeam.value, new_role: 'coach' });
            if(error) return alert("Error: " + error.message);
            loadAccounts();
        }

        async function promoteToOffice(id, name) {
            if(!confirm(`Promote ${name} to Office Staff? They'll be able to manage registration and post to the team calendar.`)) return;
            const { error } = await client.rpc('change_team_role', { target_user_id: id, p_team_id: myTeam.value, new_role: 'office' });
            if(error) return alert("Error: " + error.message);
            loadAccounts();
        }

        async function demoteToParent(id, name) {
            if(!confirm(`Demote ${name} back to Parent? They'll lose coach access immediately.`)) return;
            const { error } = await client.rpc('change_team_role', { target_user_id: id, p_team_id: myTeam.value, new_role: 'parent' });
            if(error) return alert("Error: " + error.message);
            loadAccounts();
        }

        // ============================================================
        // NOTIFICATIONS — push subscription + per-account preferences.
        // ============================================================
        const myNotificationTypes = computed(() => NOTIFICATION_TYPES.filter(t => t.roles.includes(myRole.value)));

        function urlBase64ToUint8Array(base64String) {
            const padding = '='.repeat((4 - base64String.length % 4) % 4);
            const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
            const rawData = atob(base64);
            const outputArray = new Uint8Array(rawData.length);
            for (let i = 0; i < rawData.length; i++) outputArray[i] = rawData.charCodeAt(i);
            return outputArray;
        }

        async function registerSwimaticsServiceWorker() {
            // FIX: this used to bail out entirely if pushSupported was
            // false -- but pushSupported also requires 'PushManager' in
            // window, which is a SEPARATE, unrelated capability from
            // service-worker support itself. Safari has a long history
            // of inconsistent PushManager support even on browsers that
            // fully support service workers; private/incognito modes
            // commonly disable push specifically; embedded in-app
            // browser webviews frequently lack it entirely. On any of
            // these, the service worker was never being registered at
            // all -- meaning there was nothing to even manage caching or
            // deliver updates in the first place, regardless of how the
            // service worker's own internal logic or cache version was
            // written. Offline support and the network-first freshness
            // behavior below have nothing to do with push notifications,
            // so they shouldn't be gated by that unrelated capability.
            if (!('serviceWorker' in navigator)) return null;
            try {
                // A version query string is an additional, hosting-
                // config-independent safety net: even if a CDN or
                // platform-level cache-control setting doesn't get
                // applied correctly, appending the version here makes
                // sw.js?v=N a genuinely different URL every time
                // CACHE_NAME changes, which on its own forces the
                // browser to treat it as new and check for an update --
                // completely independent of any HTTP header configuration.
                return await navigator.serviceWorker.register('/app/sw.js?v=' + SW_VERSION);
            } catch(e) {
                console.error('Service worker registration failed:', e);
                return null;
            }
        }

        async function checkExistingPushSubscription() {
            if (!pushSupported.value) { pushSubscribed.value = false; return; }
            try {
                const reg = await navigator.serviceWorker.getRegistration();
                if (!reg) { pushSubscribed.value = false; return; }
                const sub = await reg.pushManager.getSubscription();
                if (!sub) { pushSubscribed.value = false; return; }
                // FIX: a browser can only hold one push subscription per
                // device, not one per account -- if a DIFFERENT account was
                // tested on this same device earlier, the browser still
                // reports "subscribed" even though nobody ever registered
                // that subscription for the account that's logged in right
                // now. Only show "enabled" if the database row for this
                // exact endpoint actually belongs to the current user.
                const { data: { user: freshUser } } = await client.auth.getUser();
                const { data: row } = await client.from('push_subscriptions').select('user_id').eq('endpoint', sub.endpoint).maybeSingle();
                pushSubscribed.value = !!row && row.user_id === freshUser?.id;
            } catch(e) {
                pushSubscribed.value = false;
            }
            // Once we know the real subscription state, decide whether to
            // gently prompt. Slight delay so the banner appears a beat
            // after the app settles rather than fighting the first paint.
            setTimeout(maybeShowPushPrompt, 1500);
        }

        // Decides whether to surface the gentle enable-notifications banner.
        // Only prompts someone genuinely un-decided: the device supports
        // push, they're not already subscribed on this account, the browser
        // permission is still the default "ask" state (not already granted
        // or explicitly denied -- re-prompting a denial does nothing and
        // just annoys), and they haven't dismissed this banner before. The
        // dismissal is remembered per-device so it never nags on reload.
        function maybeShowPushPrompt() {
            try {
                if (!pushSupported.value) return;
                if (pushSubscribed.value) return;
                if (typeof Notification === 'undefined' || Notification.permission !== 'default') return;
                if (localStorage.getItem('push_prompt_dismissed') === '1') return;
                showPushPrompt.value = true;
            } catch(e) { /* localStorage/Notification unavailable -- just don't prompt */ }
        }

        // Banner's "Enable" button -> runs the real subscribe flow (which
        // triggers the actual iOS/browser system permission dialog, valid
        // because this is inside a genuine tap handler), then hides the
        // banner regardless of outcome.
        async function acceptPushPrompt() {
            showPushPrompt.value = false;
            await enablePushNotifications();
        }

        // Banner's "Not now" -> remember the dismissal so it doesn't
        // reappear on every load. They can still enable it any time from
        // Settings; this only suppresses the proactive banner.
        function dismissPushPrompt() {
            showPushPrompt.value = false;
            try { localStorage.setItem('push_prompt_dismissed', '1'); } catch(e) {}
        }

        async function enablePushNotifications() {
            const permission = await Notification.requestPermission();
            if (permission !== 'granted') {
                alert("Notifications were blocked. You can re-enable them in your browser or phone's notification settings for this site.");
                return;
            }
            const reg = await registerSwimaticsServiceWorker();
            if (!reg) { alert("Could not set up notifications on this device."); return; }

            const { data: { user: freshUser } } = await client.auth.getUser();

            let sub;
            try {
                sub = await reg.pushManager.getSubscription();
                // FIX: if this device already has a subscription, but it's
                // registered to a DIFFERENT account in our own database
                // (e.g. someone tested a different login on this same
                // device earlier), reusing it would either silently fail to
                // save under the new account or hijack the old one. Start
                // fresh instead so this device cleanly belongs to whoever
                // is enabling it right now.
                if (sub) {
                    const { data: existingRow } = await client.from('push_subscriptions').select('user_id').eq('endpoint', sub.endpoint).maybeSingle();
                    if (existingRow && existingRow.user_id !== freshUser?.id) {
                        await sub.unsubscribe();
                        sub = null;
                    }
                }
                if (!sub) {
                    sub = await reg.pushManager.subscribe({
                        userVisibleOnly: true,
                        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
                    });
                }
            } catch(e) {
                alert("Error subscribing to push: " + e.message);
                return;
            }

            const subJson = sub.toJSON();
            const { error } = await client.from('push_subscriptions').upsert({
                team_id: myTeam.value,
                user_id: freshUser?.id,
                endpoint: subJson.endpoint,
                p256dh: subJson.keys.p256dh,
                auth_key: subJson.keys.auth,
                user_agent: navigator.userAgent
            }, { onConflict: 'endpoint' });

            if (error) { alert("Error saving subscription: " + error.message); return; }
            pushSubscribed.value = true;
        }

        async function loadNotificationPreferences() {
            const { data: { user: freshUser } } = await client.auth.getUser();
            const { data } = await client.from('notification_preferences').select('prefs').eq('user_id', freshUser?.id).maybeSingle();
            notificationPrefs.value = data?.prefs || {};
        }

        async function toggleNotificationPref(type) {
            const current = notificationPrefs.value[type] !== false;
            const updated = { ...notificationPrefs.value, [type]: !current };
            notificationPrefs.value = updated;
            const { data: { user: freshUser } } = await client.auth.getUser();
            const { error } = await client.from('notification_preferences').upsert({
                user_id: freshUser?.id, team_id: myTeam.value, prefs: updated
            }, { onConflict: 'user_id' });
            if (error) alert("Error saving preference: " + error.message);
        }

        function openSettings() {
            currentView.value = 'settings';
            checkExistingPushSubscription();
            loadNotificationPreferences();
        }

        async function openMessages() {
            currentView.value = 'messages';
            isPageLoading.value = true;
            try {
                await loadBroadcastHistory();
                if (isAthlete.value) {
                    await loadDmEnabledCoaches();
                    await loadMyGroupConversations();
                } else if (isParent.value) {
                    await loadDmEnabledCoaches();
                    await loadMyConversations();
                } else {
                    await loadTeamParents();
                    if (!swimmers.value.length) await loadSwimmers();
                    await loadConversationsList();
                    await loadCoachGroupConversations();
                }
            } finally {
                isPageLoading.value = false;
            }
        }

        // ============================================================
        // LAYOUT CUSTOMIZATION — which nav modules a team shows, and
        // in what order. layoutDraft is a working copy edited while on
        // the Layout screen; saveLayout() writes it back.
        // ============================================================
        async function loadTeamLayout() {
            const { data } = await client.from('team_layout').select('modules').eq('team_id', myTeam.value).maybeSingle();
            if(data && Array.isArray(data.modules) && data.modules.length) teamModules.value = data.modules;
            else teamModules.value = ALL_TOGGLEABLE_MODULES.map(m => m.key);
        }

        function openLayoutEditor() {
            const enabledSet = new Set(teamModules.value);
            const orderedEnabled = teamModules.value
                .map(key => ALL_TOGGLEABLE_MODULES.find(m => m.key === key))
                .filter(Boolean)
                .map(m => ({ ...m, enabled: true }));
            const disabled = ALL_TOGGLEABLE_MODULES
                .filter(m => !enabledSet.has(m.key))
                .map(m => ({ ...m, enabled: false }));
            layoutDraft.value = [...orderedEnabled, ...disabled];
            currentView.value = 'layout';
        }

        function toggleLayoutModule(key) {
            const item = layoutDraft.value.find(m => m.key === key);
            if(item) item.enabled = !item.enabled;
        }

        function layoutDragStart(index) { draggedLayoutIndex.value = index; }
        function layoutDrop(index) {
            if(draggedLayoutIndex.value === null || draggedLayoutIndex.value === index) return;
            const item = layoutDraft.value[draggedLayoutIndex.value];
            layoutDraft.value.splice(draggedLayoutIndex.value, 1);
            layoutDraft.value.splice(index, 0, item);
            draggedLayoutIndex.value = null;
        }

        async function saveLayout() {
            const orderedEnabledKeys = layoutDraft.value.filter(m => m.enabled).map(m => m.key);
            if(!orderedEnabledKeys.length) return alert("Enable at least one module.");
            const { error } = await client.from('team_layout').upsert({ team_id: myTeam.value, modules: orderedEnabledKeys }, { onConflict: 'team_id' });
            if(error) return alert("Error saving layout: " + error.message);
            teamModules.value = orderedEnabledKeys;
            currentView.value = 'dashboard';
        }

        // ============================================================
        // COACH-GROUP ASSIGNMENTS
        // ============================================================
        async function loadCoachGroupLinks() {
            const { data, error } = await client.from('coach_group_links').select('*').eq('team_id', myTeam.value);
            if (error) console.error("Error loading coach group links:", error.message);
            const map = {};
            (data || []).forEach(link => {
                if(!map[link.coach_user_id]) map[link.coach_user_id] = [];
                map[link.coach_user_id].push(link.group_name);
            });
            coachGroupLinksMap.value = map;
        }

        async function toggleCoachGroup(coachUserId, groupName) {
            const current = coachGroupLinksMap.value[coachUserId] || [];
            let error;
            if(current.includes(groupName)) {
                ({ error } = await client.from('coach_group_links').delete().eq('coach_user_id', coachUserId).eq('group_name', groupName).eq('team_id', myTeam.value));
            } else {
                ({ error } = await client.from('coach_group_links').insert({ team_id: myTeam.value, coach_user_id: coachUserId, group_name: groupName }));
            }
            if(error) alert("Error updating group assignment: " + error.message);
            loadCoachGroupLinks();
        }

        async function loadMyAssignedGroups() {
            const { data: { user: freshUser } } = await client.auth.getUser();
            const { data } = await client.from('coach_group_links').select('group_name').eq('team_id', myTeam.value).eq('coach_user_id', freshUser?.id);
            myAssignedGroups.value = (data || []).map(r => r.group_name);
        }

        // ============================================================
        // CALENDAR
        // ============================================================
        async function loadCalendarEvents() {
            const { data, error } = await client.from('calendar_events').select('*').eq('team_id', myTeam.value).order('start_date', {ascending: true});
            if (error) console.error("Error loading calendar events:", error.message);
            calendarEvents.value = data || [];
        }

        const upcomingCalendarEvents = computed(() => {
            return calendarEvents.value.filter(e => e.start_date >= todayStr.value);
        });

        // Groups a coach is allowed to post to: owner/admin get every
        // team group, a plain coach only sees groups they're assigned to.
        const postableGroups = computed(() => {
            if(myRole.value === 'owner' || myRole.value === 'admin' || myRole.value === 'office') return teamGroupsList.value.map(g => g.name);
            return myAssignedGroups.value;
        });

        // ============================================================
        // MEET ENTRIES -- filtering by group/event, two view modes, and
        // direct entry creation for coaches. A plain coach only sees and
        // can enter swimmers in their own assigned group(s), matching
        // the coach_group_scope_meet_entries RLS policy exactly -- the
        // UI never even offers a swimmer the database would reject.
        // ============================================================
        const entriesViewMode = ref('swimmer'); // 'swimmer' | 'event'
        const meetParticipationList = ref([]);

        async function loadMeetParticipation(meetId) {
            const { data } = await client.from('meet_participation').select('*').eq('meet_id', meetId);
            meetParticipationList.value = data || [];
        }
        function participationFor(swimmerId) {
            const row = meetParticipationList.value.find(p => p.swimmer_id === swimmerId);
            return row ? row.status : 'undeclared';
        }
        async function setParticipation(meetId, swimmerId, status) {
            const isCoachContext = selectedMeet.value?.id === meetId;
            const isParentContext = parentMeetEntryTarget.value?.meet?.id === meetId;
            if (isCoachContext && coachEntryDeadlinePassed.value) return alert("The coach entry deadline for this meet has passed.");
            if (isParentContext && parentEntryDeadlinePassed.value) return alert("The entry deadline for this meet has passed.");
            const { error } = await client.from('meet_participation').upsert({
                meet_id: meetId, swimmer_id: swimmerId, status, declared_by: user.value.id
            }, { onConflict: 'meet_id,swimmer_id' });
            if (error) return alert("Error updating participation: " + error.message);
            if (selectedMeet.value?.id === meetId) loadMeetParticipation(meetId);
            if (parentMeetEntryTarget.value?.meet?.id === meetId) openParentMeetEntry(parentMeetEntryTarget.value.meet, parentMeetEntryTarget.value.swimmer);
        }
        const entriesGroupFilter = ref('');
        const rosterExportGroup = ref('');
        const groupDetailTab = ref('swimmers');
        // Tracks whether this group-details visit came from the Attendance
        // page specifically -- when true, only the Attendance tab's content
        // shows (no tab bar, no Swimmers/Settings), and vice versa when
        // false. Keeps the two entry points genuinely separate rather than
        // just defaulting to a different starting tab within one shared view.
        const groupDetailAttendanceOnly = ref(false);
        const isPageLoading = ref(false);
        const entriesEventFilter = ref('');
        const newEntrySwimmerId = ref({}); // { [meetEventId]: swimmerId } for the "by event" add-row

        // Groups this account is allowed to enter swimmers for on this
        // meet -- owner/admin/office get every group, a plain coach only
        // their own assigned group(s).
        const meetEntryGroups = computed(() => {
            if (myRole.value === 'owner' || myRole.value === 'admin' || myRole.value === 'office') return teamGroupsList.value.map(g => g.name);
            return myAssignedGroups.value;
        });

        // Swimmers eligible to be entered by THIS account -- the group
        // filter narrows further within this, but never outside it.
        const enterableSwimmers = computed(() => {
            const allowed = meetEntryGroups.value;
            return swimmers.value.filter(s => allowed.includes(s.group_name) && (!entriesGroupFilter.value || s.group_name === entriesGroupFilter.value));
        });

        const filteredMeetEvents = computed(() => {
            if (!entriesEventFilter.value) return meetEventsList.value;
            return meetEventsList.value.filter(e => e.id === entriesEventFilter.value);
        });

        function entriesForSwimmer(swimmerId) {
            return meetEntriesList.value.filter(en => en.swimmer_id === swimmerId);
        }
        function entriesForEvent(meetEventId) {
            const allowedIds = new Set(enterableSwimmers.value.map(s => s.id));
            return meetEntriesList.value.filter(en => en.meet_event_id === meetEventId && allowedIds.has(en.swimmer_id));
        }

        // Accordion state for the By Swimmer view -- only one swimmer's
        // event list expanded at a time. Clicking the same swimmer again
        // collapses it.
        const expandedSwimmerId = ref(null);
        function toggleSwimmerExpand(swimmerId) {
            expandedSwimmerId.value = expandedSwimmerId.value === swimmerId ? null : swimmerId;
        }

        // Events this swimmer can actually swim -- their own gender, plus
        // any Mixed ('X') events. swimmers.gender is stored as
        // 'male'/'female'; meet_events.gender is 'M'/'F'/'X'.
        function eventsJoinableBy(swimmer) {
            const code = swimmer.gender === 'male' ? 'M' : swimmer.gender === 'female' ? 'F' : null;
            return meetEventsList.value.filter(e => e.gender === 'X' || (code && e.gender === code));
        }

        function isEnteredIn(swimmerId, meetEventId) {
            return meetEntriesList.value.some(en => en.swimmer_id === swimmerId && en.meet_event_id === meetEventId);
        }

        // Lineup grid color-coding -- a fixed, distinct palette cycled by
        // each group's position in teamGroupsList, so a group's color
        // stays stable across renders without needing a new DB column.
        const LINEUP_PALETTE = [
            { bg: 'bg-sky-50', border: 'border-sky-200', text: 'text-sky-700', dot: 'bg-sky-500' },
            { bg: 'bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-700', dot: 'bg-emerald-500' },
            { bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-700', dot: 'bg-amber-500' },
            { bg: 'bg-violet-50', border: 'border-violet-200', text: 'text-violet-700', dot: 'bg-violet-500' },
            { bg: 'bg-rose-50', border: 'border-rose-200', text: 'text-rose-700', dot: 'bg-rose-500' },
            { bg: 'bg-cyan-50', border: 'border-cyan-200', text: 'text-cyan-700', dot: 'bg-cyan-500' },
        ];
        function groupColorFor(groupName) {
            const idx = teamGroupsList.value.findIndex(g => g.name === groupName);
            return LINEUP_PALETTE[idx >= 0 ? idx % LINEUP_PALETTE.length : 0];
        }

        // Direct toggle for the +/- buttons -- deliberately no confirm()
        // dialog here, unlike removeMeetEntry's "×" tag removal elsewhere.
        // This is meant to be fast, low-friction, and easily reversible
        // (click again to re-add), not a deliberate delete action.
        async function toggleSwimmerEventEntry(swimmerId, meetEventId) {
            if (coachEntryDeadlinePassed.value) return alert("The coach entry deadline for this meet has passed.");
            const existing = meetEntriesList.value.find(en => en.swimmer_id === swimmerId && en.meet_event_id === meetEventId);
            if (existing) {
                const { error } = await client.from('meet_entries').delete().eq('id', existing.id);
                if (error) return alert("Error removing entry: " + error.message);
                loadMeetEntries(selectedMeet.value.id);
            } else {
                await addMeetEntry(swimmerId, meetEventId);
            }
        }

        async function addMeetEntry(swimmerId, meetEventId) {
            if (!swimmerId || !meetEventId) return;
            if (coachEntryDeadlinePassed.value) return alert("The coach entry deadline for this meet has passed.");
            const already = meetEntriesList.value.some(en => en.swimmer_id === swimmerId && en.meet_event_id === meetEventId);
            if (already) return alert("Already entered in this event.");
            const { error } = await client.from('meet_entries').insert({
                meet_id: selectedMeet.value.id, swimmer_id: swimmerId, meet_event_id: meetEventId, status: 'approved'
            });
            if (error) return alert("Error adding entry: " + error.message);
            loadMeetEntries(selectedMeet.value.id);
        }

        async function removeMeetEntry(entryId) {
            if (coachEntryDeadlinePassed.value) return alert("The coach entry deadline for this meet has passed.");
            if (!confirm("Remove this entry?")) return;
            const { error } = await client.from('meet_entries').delete().eq('id', entryId);
            if (error) return alert("Error removing entry: " + error.message);
            loadMeetEntries(selectedMeet.value.id);
        }

        async function createCalendarEvent() {
            const ev = newCalendarEvent.value;
            if(!ev.title || !ev.start_date) return alert("Title and date are required.");
            const { data: { user: freshUser } } = await client.auth.getUser();
            const { error } = await client.from('calendar_events').insert({
                team_id: myTeam.value,
                group_name: ev.visibility === 'team' ? (ev.group_name || null) : null,
                visibility: ev.visibility,
                title: ev.title, event_type: ev.event_type,
                start_date: ev.start_date, start_time: ev.start_time || null, end_time: ev.end_time || null,
                location: ev.location || null, notes: ev.notes || null,
                created_by: freshUser?.id
            });
            if(error) return alert("Error creating event: " + error.message);
            newCalendarEvent.value = { title: '', event_type: 'practice', start_date: '', start_time: '', end_time: '', location: '', notes: '', group_name: '', visibility: 'team' };
            showNewCalendarEventForm.value = false;
            loadCalendarEvents();
        }

        async function deleteCalendarEvent(id) {
            if(!confirm("Remove this calendar event?")) return;
            const { error } = await client.from('calendar_events').delete().eq('id', id);
            if(error) return alert("Error: " + error.message);
            loadCalendarEvents();
        }

        // ============================================================
        // CALENDAR — month grid, filterable by which "calendar" an
        // event belongs to (Team / Coaches Only / My Personal).
        // ============================================================
        function localDateStr(d) {
            const y = d.getFullYear(), m = String(d.getMonth()+1).padStart(2,'0'), day = String(d.getDate()).padStart(2,'0');
            return `${y}-${m}-${day}`;
        }

        const calendarMonthLabel = computed(() => calendarViewDate.value.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));

        const visibleCalendarEvents = computed(() => calendarEvents.value.filter(e => calendarVisibilityFilter.value[e.visibility]));

        const eventsByDate = computed(() => {
            const map = {};
            visibleCalendarEvents.value.forEach(e => {
                if(!map[e.start_date]) map[e.start_date] = [];
                map[e.start_date].push(e);
            });
            return map;
        });

        const calendarGridDays = computed(() => {
            const year = calendarViewDate.value.getFullYear();
            const month = calendarViewDate.value.getMonth();
            const firstDow = new Date(year, month, 1).getDay();
            const daysInMonth = new Date(year, month + 1, 0).getDate();

            const makeCell = (dateObj, inMonth) => {
                const dateStr = localDateStr(dateObj);
                return { dateStr, inMonth, dayNum: dateObj.getDate(), events: eventsByDate.value[dateStr] || [], isToday: dateStr === todayStr.value };
            };

            const cells = [];
            for(let i = firstDow; i > 0; i--) cells.push(makeCell(new Date(year, month, 1 - i), false));
            for(let d = 1; d <= daysInMonth; d++) cells.push(makeCell(new Date(year, month, d), true));
            let next = 1;
            while(cells.length % 7 !== 0) cells.push(makeCell(new Date(year, month + 1, next++), false));
            return cells;
        });

        function prevMonth() { const d = new Date(calendarViewDate.value); d.setDate(1); d.setMonth(d.getMonth() - 1); calendarViewDate.value = d; }
        function nextMonth() { const d = new Date(calendarViewDate.value); d.setDate(1); d.setMonth(d.getMonth() + 1); calendarViewDate.value = d; }
        function goToToday() { calendarViewDate.value = new Date(); }
        function openCalendarDay(dateStr) { selectedCalendarDay.value = dateStr; }
        function closeCalendarDay() { selectedCalendarDay.value = null; }
        function addEventOnDay(dateStr) {
            newCalendarEvent.value.start_date = dateStr;
            showNewCalendarEventForm.value = true;
            selectedCalendarDay.value = null;
        }

        // ============================================================
        // PUSH NOTIFICATIONS (unsubscribe)
        // ============================================================
        async function disablePushNotifications() {
            if (!('serviceWorker' in navigator)) return;
            const reg = await navigator.serviceWorker.ready;
            const sub = await reg.pushManager.getSubscription();
            if (sub) {
                await client.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
                await sub.unsubscribe();
            }
            pushSubscribed.value = false;
        }

        async function sendMessage() {
            if (!announcementBody.value.trim()) return;
            if (messageTarget.value !== 'family' && !announcementTitle.value.trim()) return;
            if (messageTarget.value === 'family' && !messageFamilyId.value && !messageAthleteSwimmerId.value) return;

            sendingAnnouncement.value = true;
            // Force a fresh token before any RLS-checked write here, rather
            // than waiting on the background refresh timer -- avoids a
            // stale team_role claim rejecting the insert right after
            // joining/being promoted, without needing a manual re-login.
            await client.auth.refreshSession();
            const { data: { user: freshUser } } = await client.auth.getUser();

            if (messageTarget.value === 'family' && messageAthleteSwimmerId.value) {
                // Coach messaging an athlete (13+, has their own account)
                // directly. This ALWAYS routes into the same mandatory
                // group-chat model athletes themselves use -- there is no
                // path here that creates a private 1:1 with just the
                // athlete. Every linked parent is resolved and included
                // before the conversation is created.
                const swimmer = swimmers.value.find(s => s.id === messageAthleteSwimmerId.value);
                const athleteUserId = swimmer?.athlete_user_id;
                if (!athleteUserId) { sendingAnnouncement.value = false; alert("This athlete's account link couldn't be found."); return; }

                const { data: parentLinks } = await client.from('parent_links').select('parent_user_id').eq('swimmer_id', messageAthleteSwimmerId.value);
                const parentIds = [...new Set((parentLinks || []).map(l => l.parent_user_id))];
                if (!parentIds.length) { sendingAnnouncement.value = false; alert("This athlete has no parent linked yet, so a group chat can't be started. Link a parent to this swimmer first."); return; }

                const participantIds = [...new Set([freshUser?.id, athleteUserId, ...parentIds])];

                const { data: existing } = await client.from('conversations').select('id, participant_ids').eq('team_id', myTeam.value).eq('is_group', true).eq('athlete_user_id', athleteUserId).eq('coach_user_id', freshUser?.id).maybeSingle();
                let convoId = null, fullParticipantIds = participantIds;
                if (existing) {
                    convoId = existing.id;
                    fullParticipantIds = existing.participant_ids || participantIds;
                } else {
                    const { data: created, error: createErr } = await client.from('conversations').insert({
                        team_id: myTeam.value, is_group: true, athlete_user_id: athleteUserId, coach_user_id: freshUser?.id, participant_ids: participantIds
                    }).select().single();
                    if (createErr) { sendingAnnouncement.value = false; alert("Error starting group chat: " + createErr.message); return; }
                    convoId = created.id;
                }

                let groupAttachmentUrl = null, groupAttachmentName = null;
                if (announcementFile.value) {
                    isUploadingAttachment.value = true;
                    const uploaded = await uploadMessageAttachment(announcementFile.value);
                    isUploadingAttachment.value = false;
                    if (!uploaded) { sendingAnnouncement.value = false; return; }
                    groupAttachmentUrl = uploaded.url;
                    groupAttachmentName = uploaded.name;
                }

                const { error } = await client.from('conversation_messages').insert({
                    conversation_id: convoId, team_id: myTeam.value, sender_id: freshUser?.id, sender_role: 'coach',
                    sender_name: coachName.value || freshUser?.email || 'Coach', body: announcementBody.value.trim(),
                    participant_ids: fullParticipantIds, attachment_url: groupAttachmentUrl, attachment_name: groupAttachmentName
                });
                sendingAnnouncement.value = false;
                if (error) { alert("Error sending message: " + error.message); return; }
                announcementBody.value = '';
                announcementFile.value = null;
                messageAthleteSwimmerId.value = '';
                directRecipientSearch.value = '';
                loadCoachGroupConversations();
                return;
            }

            if (messageTarget.value === 'family') {
                // Find or create THIS COACH's own conversation with that
                // family -- each coach who messages a family gets their own
                // separate thread now, not one shared thread for the whole
                // coaching staff.
                let convoId = null;
                const { data: existing } = await client.from('conversations').select('id').eq('team_id', myTeam.value).eq('parent_user_id', messageFamilyId.value).eq('coach_user_id', freshUser?.id).maybeSingle();
                if (existing) {
                    convoId = existing.id;
                } else {
                    const { data: created, error: createErr } = await client.from('conversations').insert({ team_id: myTeam.value, parent_user_id: messageFamilyId.value, coach_user_id: freshUser?.id }).select().single();
                    if (createErr) { sendingAnnouncement.value = false; alert("Error starting conversation: " + createErr.message); return; }
                    convoId = created.id;
                }

                let directAttachmentUrl = null, directAttachmentName = null;
                if (announcementFile.value) {
                    isUploadingAttachment.value = true;
                    const uploaded = await uploadMessageAttachment(announcementFile.value);
                    isUploadingAttachment.value = false;
                    if (!uploaded) { sendingAnnouncement.value = false; return; }
                    directAttachmentUrl = uploaded.url;
                    directAttachmentName = uploaded.name;
                }

                const { error } = await client.from('conversation_messages').insert({
                    conversation_id: convoId, team_id: myTeam.value, sender_id: freshUser?.id, sender_role: 'coach', body: announcementBody.value.trim(),
                    parent_user_id: messageFamilyId.value, coach_user_id: freshUser?.id,
                    attachment_url: directAttachmentUrl, attachment_name: directAttachmentName
                });
                sendingAnnouncement.value = false;
                if (error) { alert("Error sending message: " + error.message); return; }
                announcementBody.value = '';
                announcementFile.value = '';
                messageFamilyId.value = '';
                loadConversationsList();
                return;
            }

            const groupNames = messageTarget.value === 'group' ? announcementGroups.value : null;
            const eligibleParentIds = await computeEligibleParentIds(groupNames);

            let attachmentUrl = null, attachmentName = null;
            if (announcementFile.value) {
                isUploadingAttachment.value = true;
                const uploaded = await uploadMessageAttachment(announcementFile.value);
                isUploadingAttachment.value = false;
                if (!uploaded) { sendingAnnouncement.value = false; return; }
                attachmentUrl = uploaded.url;
                attachmentName = uploaded.name;
            }

            const { error } = await client.from('coach_announcements').insert({
                team_id: myTeam.value,
                group_name: groupNames && groupNames.length === 1 ? groupNames[0] : null,
                group_names: groupNames,
                eligible_parent_ids: eligibleParentIds,
                title: announcementTitle.value.trim(),
                body: announcementBody.value.trim(),
                attachment_url: attachmentUrl,
                attachment_name: attachmentName,
                created_by: freshUser?.id
            });
            sendingAnnouncement.value = false;
            if (error) { alert("Error sending message: " + error.message); return; }
            announcementTitle.value = '';
            announcementBody.value = '';
            announcementGroups.value = [];
            announcementFile.value = null;
            loadBroadcastHistory();
        }

        // Computes who should be able to see/get notified about a
        // team or group announcement, at send time -- stored directly
        // on the row so both the RLS visibility check and the push
        // notification target list read from the exact same precomputed
        // list, with no join required at read time (Realtime-safe).
        async function computeEligibleParentIds(groupNames) {
            if (!groupNames || !groupNames.length) {
                const { data, error } = await client.rpc('get_team_members', { p_team_id: myTeam.value });
                if (error) console.error("Error loading team members:", error.message);
                return (data || []).filter(m => m.role === 'parent' || m.role === 'athlete').map(m => m.id);
            }
            const { data: swimmersInGroups } = await client.from('swimmers').select('id, athlete_user_id').eq('team_id', myTeam.value).in('group_name', groupNames);
            const swimmerIds = (swimmersInGroups || []).map(s => s.id);
            const athleteIds = (swimmersInGroups || []).map(s => s.athlete_user_id).filter(Boolean);
            if (!swimmerIds.length) return athleteIds;
            const { data: links } = await client.from('parent_links').select('parent_user_id').in('swimmer_id', swimmerIds);
            const parentIds = (links || []).map(l => l.parent_user_id);
            return [...new Set([...parentIds, ...athleteIds])];
        }

        // Classifies an attachment by extension so it can be shown as an
        // actual image/video preview instead of a generic download link.
        function attachmentType(filename) {
            if (!filename) return 'file';
            const ext = filename.split('.').pop().toLowerCase();
            if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) return 'image';
            if (['mp4', 'mov', 'webm', 'm4v'].includes(ext)) return 'video';
            return 'file';
        }

        async function uploadMessageAttachment(file) {
            const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
            const filePath = `${myTeam.value}/${Date.now()}_${safeName}`;
            const { error } = await client.storage.from('announcement-attachments').upload(filePath, file);
            if (error) { alert("Error uploading attachment: " + error.message); return null; }
            const { data: urlData } = client.storage.from('announcement-attachments').getPublicUrl(filePath);
            return { url: urlData.publicUrl, name: file.name };
        }

        async function loadBroadcastHistory() {
            const { data, error } = await client.from('coach_announcements').select('*').eq('team_id', myTeam.value).order('created_at', { ascending: false }).limit(30);
            if (error) { console.error(error.message); return; }
            const rows = data || [];
            const { data: allMembers, error: membersError } = await client.rpc('get_team_members', { p_team_id: myTeam.value }); if (membersError) console.error("Error loading team members:", membersError.message);
            broadcastHistory.value = rows.map(a => {
                const sender = (allMembers || []).find(m => m.id === a.created_by);
                return { ...a, senderName: sender ? (sender.name || sender.email) : 'A Coach' };
            });
            subscribeToAnnouncements();
        }

        // Live updates for announcements -- a new one appears immediately
        // for anyone with Messages open, no refresh needed. Separate
        // channel from the conversation-thread subscription so opening a
        // thread doesn't interrupt this one.
        let announcementsRealtimeChannel = null;

        function subscribeToAnnouncements() {
            unsubscribeFromAnnouncements();
            if (!myTeam.value) return;
            announcementsRealtimeChannel = client
                .channel(`announcements-${myTeam.value}`)
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'coach_announcements', filter: `team_id=eq.${myTeam.value}` }, async (payload) => {
                    if (broadcastHistory.value.some(a => a.id === payload.new.id)) return;
                    const { data: allMembers, error } = await client.rpc('get_team_members', { p_team_id: myTeam.value }); if (error) console.error("Error loading team members:", error.message);
                    const sender = (allMembers || []).find(m => m.id === payload.new.created_by);
                    const enriched = { ...payload.new, senderName: sender ? (sender.name || sender.email) : 'A Coach' };
                    broadcastHistory.value = [enriched, ...broadcastHistory.value];
                })
                .subscribe();
        }

        function unsubscribeFromAnnouncements() {
            if (announcementsRealtimeChannel) {
                client.removeChannel(announcementsRealtimeChannel);
                announcementsRealtimeChannel = null;
            }
        }

        // A coach only ever sees conversations where THEY are the assigned
        // coach (RLS enforces this automatically now -- owner/admin see
        // every conversation on the team, everyone else only their own),
        // so this query doesn't need any extra filtering beyond team_id.
        async function loadConversationsList() {
            const { data, error } = await client.from('conversations').select('*').eq('team_id', myTeam.value).order('updated_at', { ascending: false });
            if (error) { console.error(error.message); return; }
            const convos = data || [];
            const ids = convos.map(c => c.id);
            let lastMessages = {};
            if (ids.length) {
                const { data: msgs } = await client.from('conversation_messages').select('*').in('conversation_id', ids).order('created_at', { ascending: false });
                (msgs || []).forEach(m => { if (!lastMessages[m.conversation_id]) lastMessages[m.conversation_id] = m.body; });
            }
            conversationsList.value = convos.map(c => {
                const parent = teamParents.value.find(p => p.id === c.parent_user_id);
                return { ...c, parentName: parent ? (parent.name || parent.email) : 'Unknown Family', lastMessage: lastMessages[c.id] || '(no messages yet)' };
            });
        }

        // Live updates for whichever conversation thread is currently
        // open -- a new message from the other side appears immediately,
        // no refresh needed. Only one subscription is ever active at a
        // time; opening a different thread swaps it out.
        let conversationRealtimeChannel = null;

        function subscribeToConversation(conversationId) {
            unsubscribeFromConversation();
            if (!conversationId) return;
            conversationRealtimeChannel = client
                .channel(`conversation-${conversationId}`)
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conversation_messages', filter: `conversation_id=eq.${conversationId}` }, (payload) => {
                    if (!conversationThread.value.some(m => m.id === payload.new.id)) {
                        conversationThread.value = [...conversationThread.value, payload.new];
                    }
                    if (!isParent.value) loadConversationsList();
                })
                .subscribe();
        }

        function unsubscribeFromConversation() {
            if (conversationRealtimeChannel) {
                client.removeChannel(conversationRealtimeChannel);
                conversationRealtimeChannel = null;
            }
        }

        async function openConversationThread(convo) {
            openConversationId.value = convo.id;
            const { data } = await client.from('conversation_messages').select('*').eq('conversation_id', convo.id).order('created_at', { ascending: true });
            conversationThread.value = data || [];
            subscribeToConversation(convo.id);
        }

        // ============================================================
        // PARENT SIDE -- a parent can have several separate conversations,
        // one per coach they've chosen to message (not one shared thread
        // with the whole staff). loadDmEnabledCoaches() drives who they
        // can start a NEW conversation with; existing conversations stay
        // visible and repliable even if that coach later opts out.
        // ============================================================
        async function loadDmEnabledCoaches() {
            const { data, error } = await client.rpc('get_dm_enabled_coaches', { p_team_id: myTeam.value });
            if (error) { console.error(error.message); return; }
            dmEnabledCoaches.value = data || [];
        }

        async function loadMyConversations() {
            const { data: { user: freshUser } } = await client.auth.getUser();
            const { data: convos } = await client.from('conversations').select('*').eq('team_id', myTeam.value).eq('parent_user_id', freshUser?.id).order('updated_at', { ascending: false });
            const list = convos || [];
            const ids = list.map(c => c.id);
            let lastMessages = {};
            if (ids.length) {
                const { data: msgs } = await client.from('conversation_messages').select('*').in('conversation_id', ids).order('created_at', { ascending: false });
                (msgs || []).forEach(m => { if (!lastMessages[m.conversation_id]) lastMessages[m.conversation_id] = m.body; });
            }
            const { data: allMembers, error } = await client.rpc('get_team_members', { p_team_id: myTeam.value }); if (error) console.error("Error loading team members:", error.message);
            myConversations.value = list.map(c => {
                const coach = (allMembers || []).find(m => m.id === c.coach_user_id);
                return { ...c, coachName: coach ? (coach.name || coach.email) : 'Coach', lastMessage: lastMessages[c.id] || '(no messages yet)' };
            });
        }

        async function openParentConversationThread(convo) {
            openParentConvoId.value = convo.id;
            const { data } = await client.from('conversation_messages').select('*').eq('conversation_id', convo.id).order('created_at', { ascending: true });
            conversationThread.value = data || [];
            subscribeToConversation(convo.id);
        }

        function closeParentConversation() {
            openParentConvoId.value = null;
            unsubscribeFromConversation();
        }

        async function startConversationWithCoach() {
            if (!selectedCoachForNewConvo.value) return;
            await client.auth.refreshSession();
            const { data: { user: freshUser } } = await client.auth.getUser();
            const coachId = selectedCoachForNewConvo.value;

            const { data: existing } = await client.from('conversations').select('*').eq('team_id', myTeam.value).eq('parent_user_id', freshUser?.id).eq('coach_user_id', coachId).maybeSingle();
            let convo = existing;
            if (!convo) {
                const { data: created, error } = await client.from('conversations').insert({ team_id: myTeam.value, parent_user_id: freshUser?.id, coach_user_id: coachId }).select().single();
                if (error) { alert("Error starting conversation: " + error.message); return; }
                convo = created;
            }
            selectedCoachForNewConvo.value = '';
            await loadMyConversations();
            const fullConvo = myConversations.value.find(c => c.id === convo.id) || convo;
            openParentConversationThread(fullConvo);
        }

        // ============================================================
        // ATHLETE GROUP CHAT -- the mandatory-parent-included messaging
        // path for the 'athlete' role. There is no function anywhere in
        // this file that lets an athlete create or send into a
        // conversation without every one of their linked parents also
        // being a participant -- startGroupChatWithCoach() always
        // resolves and includes them, and the RLS policies (see
        // schema) only allow group-conversation access to users listed
        // in participant_ids, which always includes the parent(s).
        // ============================================================
        const myGroupConversations = ref([]);
        const openGroupConvoId = ref(null);
        const groupConversationThread = ref([]);

        async function loadMyGroupConversations() {
            const { data: { user: freshUser } } = await client.auth.getUser();
            const { data: convos } = await client.from('conversations').select('*').eq('team_id', myTeam.value).eq('is_group', true).eq('athlete_user_id', freshUser?.id).order('updated_at', { ascending: false });
            const list = convos || [];
            const { data: allMembers, error } = await client.rpc('get_team_members', { p_team_id: myTeam.value }); if (error) console.error("Error loading team members:", error.message);
            myGroupConversations.value = list.map(c => {
                const coach = (allMembers || []).find(m => m.id === c.coach_user_id);
                return { ...c, coachName: coach ? (coach.name || coach.email) : 'Coach' };
            });
        }

        // Coach-side: their own group chats with athletes (each one
        // always includes that athlete's linked parent(s) as well).
        const coachGroupConversations = ref([]);
        async function loadCoachGroupConversations() {
            const { data: { user: freshUser } } = await client.auth.getUser();
            const { data: convos } = await client.from('conversations').select('*').eq('team_id', myTeam.value).eq('is_group', true).eq('coach_user_id', freshUser?.id).order('updated_at', { ascending: false });
            const list = convos || [];
            const { data: allMembers, error } = await client.rpc('get_team_members', { p_team_id: myTeam.value }); if (error) console.error("Error loading team members:", error.message);
            coachGroupConversations.value = list.map(c => {
                const athlete = (allMembers || []).find(m => m.id === c.athlete_user_id);
                return { ...c, athleteName: athlete ? (athlete.name || athlete.email) : 'Athlete' };
            });
        }

        async function startGroupChatWithCoach() {
            if (!selectedCoachForNewConvo.value) return;
            await client.auth.refreshSession();
            const { data: { user: freshUser } } = await client.auth.getUser();
            const coachId = selectedCoachForNewConvo.value;

            // Always resolve every linked parent -- this is the actual
            // safety mechanism, not just a UI convention. A group
            // conversation with no parent participants is never created.
            const myOwnSwimmer = myLinkedSwimmers.value[0];
            if (!myOwnSwimmer) { alert("Your athlete profile isn't linked to a swimmer record yet -- ask your coach to check your account."); return; }
            const { data: parentLinks } = await client.from('parent_links').select('parent_user_id').eq('swimmer_id', myOwnSwimmer.id);
            const parentIds = [...new Set((parentLinks || []).map(l => l.parent_user_id))];
            if (!parentIds.length) { alert("No parent is linked to your athlete profile yet, so a group chat can't be started. Ask your coach to link a parent account first."); return; }

            const participantIds = [...new Set([freshUser?.id, coachId, ...parentIds])];

            const { data: existing } = await client.from('conversations').select('*').eq('team_id', myTeam.value).eq('is_group', true).eq('athlete_user_id', freshUser?.id).eq('coach_user_id', coachId).maybeSingle();
            let convo = existing;
            if (!convo) {
                const { data: created, error } = await client.from('conversations').insert({
                    team_id: myTeam.value, is_group: true, athlete_user_id: freshUser?.id, coach_user_id: coachId, participant_ids: participantIds
                }).select().single();
                if (error) { alert("Error starting group chat: " + error.message); return; }
                convo = created;
            }
            selectedCoachForNewConvo.value = '';
            await loadMyGroupConversations();
            const fullConvo = myGroupConversations.value.find(c => c.id === convo.id) || convo;
            openGroupConversationThread(fullConvo);
        }

        async function openGroupConversationThread(convo) {
            openGroupConvoId.value = convo.id;
            const { data } = await client.from('conversation_messages').select('*').eq('conversation_id', convo.id).order('created_at', { ascending: true });
            groupConversationThread.value = data || [];
            subscribeToGroupConversation(convo.id);
        }

        function closeGroupConversation() {
            openGroupConvoId.value = null;
            unsubscribeFromConversation();
        }

        async function sendGroupMessage() {
            if (!conversationReply.value.trim() && !conversationReplyFile.value) return;
            await client.auth.refreshSession();
            const { data: { user: freshUser } } = await client.auth.getUser();
            const convo = myGroupConversations.value.find(c => c.id === openGroupConvoId.value) || coachGroupConversations.value.find(c => c.id === openGroupConvoId.value);
            if (!convo || !convo.participant_ids) return;

            const bodyToSend = conversationReply.value.trim();
            conversationReply.value = '';

            let replyAttachmentUrl = null, replyAttachmentName = null;
            if (conversationReplyFile.value) {
                const uploaded = await uploadMessageAttachment(conversationReplyFile.value);
                if (!uploaded) return;
                replyAttachmentUrl = uploaded.url;
                replyAttachmentName = uploaded.name;
            }
            conversationReplyFile.value = null;

            const senderRole = isAthlete.value ? 'athlete' : (isParent.value ? 'parent' : 'coach');
            const senderDisplayName = coachName.value || user.value?.email || 'Someone';

            const { data: inserted, error } = await client.from('conversation_messages').insert({
                conversation_id: convo.id, team_id: myTeam.value, sender_id: freshUser?.id, sender_role: senderRole,
                sender_name: senderDisplayName, body: bodyToSend, participant_ids: convo.participant_ids,
                attachment_url: replyAttachmentUrl, attachment_name: replyAttachmentName
            }).select().single();
            if (error) { alert("Error sending message: " + error.message); conversationReply.value = bodyToSend; return; }

            if (!groupConversationThread.value.some(m => m.id === inserted.id)) {
                groupConversationThread.value = [...groupConversationThread.value, inserted];
            }
        }

        let groupConversationRealtimeChannel = null;

        function subscribeToGroupConversation(conversationId) {
            unsubscribeFromConversation();
            if (!conversationId) return;
            groupConversationRealtimeChannel = client
                .channel(`group-conversation-${conversationId}`)
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conversation_messages', filter: `conversation_id=eq.${conversationId}` }, (payload) => {
                    if (!groupConversationThread.value.some(m => m.id === payload.new.id)) {
                        groupConversationThread.value = [...groupConversationThread.value, payload.new];
                    }
                })
                .subscribe();
        }

        async function sendConversationReply() {
            if (!conversationReply.value.trim() && !conversationReplyFile.value) return;
            await client.auth.refreshSession();
            const { data: { user: freshUser } } = await client.auth.getUser();

            const convoId = isParent.value ? openParentConvoId.value : openConversationId.value;
            if (!convoId) return;

            let parentUserIdForMessage, coachUserIdForMessage;
            if (isParent.value) {
                parentUserIdForMessage = freshUser?.id;
                coachUserIdForMessage = myConversations.value.find(c => c.id === convoId)?.coach_user_id;
            } else {
                const convo = conversationsList.value.find(c => c.id === openConversationId.value);
                parentUserIdForMessage = convo?.parent_user_id;
                coachUserIdForMessage = freshUser?.id;
            }

            const bodyToSend = conversationReply.value.trim();
            conversationReply.value = '';

            let replyAttachmentUrl = null, replyAttachmentName = null;
            if (conversationReplyFile.value) {
                const uploaded = await uploadMessageAttachment(conversationReplyFile.value);
                if (!uploaded) return;
                replyAttachmentUrl = uploaded.url;
                replyAttachmentName = uploaded.name;
            }
            conversationReplyFile.value = null;

            const { data: inserted, error } = await client.from('conversation_messages').insert({
                conversation_id: convoId, team_id: myTeam.value, sender_id: freshUser?.id,
                sender_role: isParent.value ? 'parent' : 'coach', body: bodyToSend,
                parent_user_id: parentUserIdForMessage, coach_user_id: coachUserIdForMessage,
                attachment_url: replyAttachmentUrl, attachment_name: replyAttachmentName
            }).select().single();
            if (error) { alert("Error sending message: " + error.message); conversationReply.value = bodyToSend; return; }

            // Show it immediately rather than waiting on the realtime
            // round-trip -- the realtime handler is guarded against
            // double-adding, so this is safe even if that event also
            // arrives moments later.
            if (!conversationThread.value.some(m => m.id === inserted.id)) {
                conversationThread.value = [...conversationThread.value, inserted];
            }
        }

        // ============================================================
        // NAV DISPATCH — maps each toggleable module key to a label
        // and an action, so the nav dropdown can be rendered from
        // teamModules (order + on/off) instead of being hardcoded.
        // ============================================================
        const MODULE_DEFS = {
            'home': { label: 'Home', icon: '🏠', feature: 'workouts', activeViews: ['home'], onSelect: async () => { currentView.value = 'home'; await Promise.all([loadMeets(), loadSwimmers().then(() => { loadTodayAttendanceSummary(); loadAttendanceSummary(); }), loadWorkouts()]); } },
            'dashboard': { label: 'Workouts', icon: '🏊', feature: 'workouts', activeViews: ['dashboard'], onSelect: async () => { currentView.value = 'dashboard'; await Promise.all([loadMeets(), loadSwimmers().then(() => { loadTodayAttendanceSummary(); loadAttendanceSummary(); })]); } },
            'analytics': { label: 'Analytics', icon: '📊', feature: 'workouts', activeViews: ['analytics'], onSelect: async () => { currentView.value = 'analytics'; } },
            'season-planning': { label: 'Season', icon: '🗓️', feature: 'workouts', activeViews: ['season-planning','plan-builder'], onSelect: async () => { currentView.value = 'season-planning'; } },
            'groups': { label: 'Groups', icon: '👥', feature: 'roster', activeViews: ['groups','group-details'], onSelect: async () => { currentView.value = 'groups'; selectedGroupForEdit.value = null; await Promise.all([loadSwimmers(), loadSeasons(), loadAttendanceSummary()]); } },
            'attendance': { label: 'Attendance', icon: '✅', feature: 'attendance', activeViews: ['attendance'], onSelect: async () => { currentView.value = 'attendance'; selectedGroupForEdit.value = null; await Promise.all([loadSwimmers(), loadSeasons(), loadAttendanceSummary(), loadTodayAttendanceByGroup()]); } },
            'meets': { label: 'Meets', icon: '🏆', feature: 'meets', activeViews: ['meets','meet-detail','create-meet'], onSelect: async () => { currentView.value = 'meets'; await loadMeets(); } },
            'calendar': { label: 'Calendar', icon: '📅', feature: 'calendar', activeViews: ['calendar'], onSelect: async () => { currentView.value = 'calendar'; await Promise.all([loadCalendarEvents(), loadMyAssignedGroups()]); } },
            'staff': { label: 'Staff', icon: '🧑\u200d🏫', feature: 'admin', activeViews: ['staff'], onSelect: async () => { currentView.value = 'staff'; await Promise.all([loadStaff(), loadCoachGroupLinks(), loadPendingCoachRequests()]); } },
            'accounts': { label: 'Accounts', icon: '👤', feature: 'admin', activeViews: ['accounts'], onSelect: async () => { currentView.value = 'accounts'; await Promise.all([loadAccounts(), loadFamilyAccounts()]); } },
        };

        // Mirrors team_plan_level() / team_has_feature() in the database
        // exactly -- this is UI-only (hiding what a team hasn't paid for),
        // the real enforcement is still the RLS policies on the actual
        // data tables. Keeping both in sync matters: this just prevents
        // someone from seeing a nav item for a page that would load empty.
        // DEMO-only display override -- lets that one account preview
        // what the nav looks like at each tier for pitching purposes,
        // without touching the real teams.plan value in the database or
        // affecting RLS in any way. Underlying data access is unchanged;
        // this only ever affects what THIS UI shows. Restricted to the
        // literal team id 'DEMO' so no real customer can ever reach it.
        const demoTierOverride = ref(null);

        const teamFeatureLevel = computed(() => {
            if (myTeam.value === 'DEMO' && demoTierOverride.value) {
                return { individual: 1, bronze: 1, silver: 2, gold: 3 }[demoTierOverride.value] ?? 3;
            }
            if (!['trialing', 'active', 'grandfathered'].includes(myTeamSubStatus.value)) return 0;
            if (myTeamPlan.value === 'individual' || myTeamPlan.value === 'bronze') return 1;
            if (myTeamPlan.value === 'silver') return 2;
            if (myTeamPlan.value === 'gold') return 3;
            return 0;
        });
        const FEATURE_LEVELS = { workouts: 1, roster: 2, attendance: 2, calendar: 2, meets: 3, messages: 3, notifications: 3, admin: 3 };
        function hasFeature(key) {
            if (!key) return true;
            return teamFeatureLevel.value >= (FEATURE_LEVELS[key] || 0);
        }

        const navModules = computed(() => teamModules.value
            .filter(key => MODULE_DEFS[key] && hasFeature(MODULE_DEFS[key].feature) && (!MODULE_DEFS[key].ownerAdminOnly || myRole.value === 'owner' || myRole.value === 'admin'))
            .map(key => ({ key, label: MODULE_DEFS[key].label, icon: MODULE_DEFS[key].icon })));

        // Mobile drawer ("More" menu) specifically excludes dashboard, groups,
        // and meets -- those already have their own direct, dedicated tabs in
        // the mobile bottom bar, so repeating them here would just be the
        // same items shown twice.
        const drawerNavModules = computed(() => navModules.value.filter(m => !['dashboard', 'attendance'].includes(m.key)));

        // Generic helper for nav buttons outside the MODULE_DEFS system
        // (parent/athlete and office role sidebars) -- same properly-awaited
        // loading pattern as selectModule, without needing a separately
        // named function for every single button.
        async function navigateTo(viewName, loaders = []) {
            currentView.value = viewName;
            mobileNavOpen.value = false;
            if (!loaders.length) return;
            isPageLoading.value = true;
            try {
                await Promise.all(loaders.map(fn => fn()));
            } finally {
                isPageLoading.value = false;
            }
        }

        async function selectModule(key) {
            if(!MODULE_DEFS[key]) return;
            isPageLoading.value = true;
            try {
                await MODULE_DEFS[key].onSelect();
            } finally {
                isPageLoading.value = false;
            }
        }

        // FIX: closing the nav dropdown used to rely on an invisible
        // full-screen overlay div, which depends on CSS stacking-context
        // behavior that isn't reliable across every mobile browser. A
        // real document-level click listener works everywhere: if the
        // menu is open and the tap/click landed outside both the
        // hamburger button AND the slide-out drawer itself, close it.
        // (The drawer also has its own backdrop with a direct close
        // handler -- this is the fallback for anything the backdrop
        // doesn't cover.)
        function handleOutsideNavClick(e) {
            if (
                mobileNavOpen.value &&
                navMenuRef.value && !navMenuRef.value.contains(e.target) &&
                drawerRef.value && !drawerRef.value.contains(e.target)
            ) {
                mobileNavOpen.value = false;
            }
        }

        onMounted(() => {
            document.addEventListener('click', handleOutsideNavClick);
        });

        async function buildInviteLink(role) {
            const { data, error } = await client.from('teams').select('password').eq('id', myTeam.value).single();
            if (error) { alert("Error building invite link: " + error.message); return null; }
            if (!data || !data.password) { alert("Couldn't find this team's vault credentials -- contact support."); return null; }
            const encodedPwd = btoa(data.password);
            return `${window.location.origin}${window.location.pathname}?invite=${myTeam.value}&key=${encodedPwd}&role=${role}`;
        }

        async function copyInviteLink() {
            const link = await buildInviteLink('coach');
            if (!link) return;
            try {
                await navigator.clipboard.writeText(link);
                alert("Magic Invite Link copied! Text this to your assistant coaches.");
            } catch (e) {
                alert("Couldn't copy automatically -- here's the link to copy by hand:\n\n" + link);
            }
        }

        // Sends the coach invite link via the person's own texting or
        // email app, prefilled and ready to send -- an alternative to
        // copying and pasting it manually.
        async function textInviteLink(role) {
            const link = await buildInviteLink(role);
            if (!link) return;
            const body = encodeURIComponent(`Join our team on Swimatics: ${link}`);
            window.location.href = `sms:?body=${body}`;
        }

        async function emailInviteLink(role) {
            const link = await buildInviteLink(role);
            if (!link) return;
            const subject = encodeURIComponent(`Join ${setupTeamName.value || myTeam.value} on Swimatics`);
            const body = encodeURIComponent(`You're invited to join our team on Swimatics!\n\n${link}`);
            window.location.href = `mailto:?subject=${subject}&body=${body}`;
        }

        // Individualized athlete link -- a parent generates this for ONE
        // specific swimmer. Carries the swimmer's own id in the URL, so
        // whoever clicks it and signs in gets linked to THAT exact
        // athlete profile automatically (via join_team_as_athlete),
        // instead of manually searching their own name from a roster.
        async function buildAthleteInviteLink(swimmerId) {
            const { data, error } = await client.from('teams').select('password').eq('id', myTeam.value).single();
            if (error || !data?.password) { alert("Error building link: " + (error?.message || "couldn't find team credentials")); return null; }
            const encodedPwd = btoa(data.password);
            return `${window.location.origin}${window.location.pathname}?invite=${myTeam.value}&key=${encodedPwd}&role=athlete&swimmer=${swimmerId}`;
        }

        async function copyAthleteLink(swimmerId, swimmerName) {
            const link = await buildAthleteInviteLink(swimmerId);
            if (!link) return;
            try {
                await navigator.clipboard.writeText(link);
                alert(`Account link for ${swimmerName} copied!`);
            } catch (e) {
                alert("Couldn't copy automatically -- here's the link to copy by hand:\n\n" + link);
            }
        }

        async function textAthleteLink(swimmerId) {
            const link = await buildAthleteInviteLink(swimmerId);
            if (!link) return;
            const body = encodeURIComponent(`Here's your link to set up your own Swimatics account: ${link}`);
            window.location.href = `sms:?body=${body}`;
        }

        async function emailAthleteLink(swimmerId, swimmerName) {
            const link = await buildAthleteInviteLink(swimmerId);
            if (!link) return;
            const subject = encodeURIComponent(`Your Swimatics account, ${swimmerName}`);
            const body = encodeURIComponent(`Here's your personal link to set up your own Swimatics account:\n\n${link}`);
            window.location.href = `mailto:?subject=${subject}&body=${body}`;
        }

        async function showInviteQRCode() {
            if (typeof QRCode === 'undefined') {
                alert("The QR code library didn't load, likely a connection hiccup or an ad-blocker. Check your internet connection, then hard-refresh the page (Cmd+Shift+R) and try again.");
                return;
            }
            const link = await buildInviteLink('parent');
            if (!link) return;
            try {
                qrCodeDataUrl.value = await QRCode.toDataURL(link, { width: 320, margin: 2 });
                showQRCode.value = true;
            } catch (e) {
                alert("Error generating QR code: " + e.message);
            }
        }

        function closeQRCode() {
            showQRCode.value = false;
            qrCodeDataUrl.value = '';
        }

        // ============================================================
        // ROSTER
        // ============================================================
        async function loadSwimmers() {
            const { data, error } = await client.from("swimmers").select("*").eq('team_id', myTeam.value).eq('active', true).order('last_name', {ascending: true});
            if (error) console.error("Error loading swimmers:", error.message);
            swimmers.value = data || [];
            loadTeamParents();
            loadParentLinks();
            loadFamilyAccounts();
        }

        const isAddingSwimmer = ref(false);
        async function addSwimmer() {
            if(!newSwimmer.value.first_name || !newSwimmer.value.last_name) return alert("First and last name required.");
            if (isAddingSwimmer.value) return;
            isAddingSwimmer.value = true;
            try {
                const { error } = await client.from("swimmers").insert({
                    team_id: myTeam.value,
                    first_name: newSwimmer.value.first_name.trim(),
                    last_name: newSwimmer.value.last_name.trim(),
                    birthdate: newSwimmer.value.birthdate || null,
                    group_name: newSwimmer.value.group_name || null,
                    gender: newSwimmer.value.gender || null
                });
                if(error) return alert("Error adding swimmer: " + error.message);
                newSwimmer.value = { first_name: '', last_name: '', birthdate: '', group_name: '', gender: '' };
                loadSwimmers();
            } finally {
                isAddingSwimmer.value = false;
            }
        }

        async function deleteSwimmer(id) {
            if(!confirm("Remove this swimmer from the roster? Attendance and times history stay, but they'll vanish from menus.")) return;
            const { error } = await client.from("swimmers").update({ active: false }).eq('id', id);
            if (error) { alert("Error removing swimmer: " + error.message); return; }
            loadSwimmers();
        }

        async function updateSwimmerGroup(swimmerId, newGroup) {
            if(!newGroup) return;
            const { error } = await client.from("swimmers").update({ group_name: newGroup }).eq('id', swimmerId);
            if(error) return alert("Error moving swimmer: " + error.message);
            loadSwimmers();
        }

        async function loadTeamParents() {
            const { data, error } = await client.rpc('get_team_members', { p_team_id: myTeam.value });
            if (error) console.error("Error loading team members:", error.message);
            teamParents.value = (data || []).filter(m => m.role === 'parent');
        }

        async function loadParentLinks() {
            const { data, error } = await client.from("parent_links").select("*").eq('team_id', myTeam.value);
            if (error) console.error("Error loading parent links:", error.message);
            const map = {};
            (data || []).forEach(link => {
                const parent = teamParents.value.find(p => p.id === link.parent_user_id);
                if(!map[link.swimmer_id]) map[link.swimmer_id] = [];
                map[link.swimmer_id].push({ linkId: link.id, parentUserId: link.parent_user_id, name: parent?.name, email: parent?.email });
            });
            parentLinksBySwimmer.value = map;
        }

        async function linkParentToSwimmer(swimmerId, parentUserId) {
            if(!parentUserId) return;
            const { error } = await client.from("parent_links").insert({ team_id: myTeam.value, swimmer_id: swimmerId, parent_user_id: parentUserId });
            if(error) { if(error.code !== '23505') alert("Error linking parent: " + error.message); return; }
            loadParentLinks();
        }

        async function unlinkParent(linkId) {
            await client.from("parent_links").delete().eq('id', linkId);
            loadParentLinks();
        }

        // ============================================================
        // ATTENDANCE
        // ============================================================
        const planStatusDisplay = computed(() => {
            const planNames = { individual: 'Individual', bronze: 'Bronze', silver: 'Silver', gold: 'Gold' };
            const planLabel = planNames[myTeamPlan.value] || null;

            if (!planLabel) return { label: 'No plan selected', detail: 'Choose a plan to unlock the rest of Swimatics.', urgent: false, showPortal: false };
            if (myTeamSubStatus.value === 'grandfathered') return { label: planLabel, detail: 'Complimentary access — no billing on this account.', urgent: false, showPortal: false };
            if (myTeamSubStatus.value === 'trialing') {
                const daysLeft = myTeamTrialEnds.value ? Math.max(0, Math.ceil((new Date(myTeamTrialEnds.value) - new Date()) / 86400000)) : null;
                return { label: `${planLabel} — Free Trial`, detail: daysLeft != null ? `${daysLeft} day${daysLeft === 1 ? '' : 's'} left, then billing starts automatically.` : 'Trial in progress.', urgent: false, showPortal: true };
            }
            if (myTeamSubStatus.value === 'active') return { label: planLabel, detail: 'Active subscription.', urgent: false, showPortal: true };
            if (myTeamSubStatus.value === 'past_due') return { label: planLabel, detail: 'Payment failed — please update your card to avoid losing access.', urgent: true, showPortal: true };
            if (myTeamSubStatus.value === 'canceled') {
                const daysLeft = myTeamCanceledAt.value ? Math.max(0, 7 - Math.floor((new Date() - new Date(myTeamCanceledAt.value)) / 86400000)) : null;
                const detail = daysLeft != null
                    ? `Canceled — all data will be permanently deleted in ${daysLeft} day${daysLeft === 1 ? '' : 's'} unless you resubscribe.`
                    : 'Subscription canceled — gated features are no longer available.';
                return { label: planLabel, detail, urgent: true, showPortal: true };
            }
            return { label: planLabel, detail: '', urgent: false, showPortal: true };
        });

        const selectedSeasonName = computed(() => {
            const s = seasonsList.value.find(s => s.id === selectedSeasonId.value);
            return s ? s.name : 'All-Time';
        });

        const filteredAttendanceSwimmers = computed(() => {
            return swimmers.value.filter(s => !attendanceGroupFilter.value || s.group_name === attendanceGroupFilter.value);
        });

        async function loadAttendanceForDate() {
            const { data, error } = await client.from("attendance").select("*").eq('team_id', myTeam.value).eq('practice_date', attendanceDate.value);
            if (error) console.error("Error loading attendance for date:", error.message);
            const map = {};
            (data || []).forEach(a => { map[a.swimmer_id] = a.status; });
            attendanceMap.value = map;
        }

        async function setAttendance(swimmerId, status) {
            attendanceMap.value = { ...attendanceMap.value, [swimmerId]: status };
            const { data: { user: freshUser } } = await client.auth.getUser();
            const { error } = await client.from("attendance").upsert({
                team_id: myTeam.value, swimmer_id: swimmerId, practice_date: attendanceDate.value,
                status, marked_by: freshUser?.id
            }, { onConflict: 'swimmer_id,practice_date' });
            if(error) { alert("Error saving attendance: " + error.message); return; }
            loadAttendanceSummary();
        }

        // Roster page shows every swimmer, grouped by their group_name, in
        // the team's configured group order (plus an "unassigned" bucket).
        const swimmersByGroup = computed(() => {
            const buckets = {};
            teamGroupsList.value.forEach(g => { buckets[g.name] = []; });
            const unassigned = [];
            swimmers.value.forEach(s => {
                if(s.group_name && buckets[s.group_name] !== undefined) buckets[s.group_name].push(s);
                else unassigned.push(s);
            });
            return {
                groups: teamGroupsList.value.map(g => ({ name: g.name, swimmers: buckets[g.name] })),
                unassigned
            };
        });

        // Computes attendance % for every individual swimmer (for the
        // inline badge next to their name) AND the per-group aggregate
        // (for the summary card at the bottom of the drill-down), scoped
        // to whichever swimmers are currently loaded.
        async function loadSeasons() {
            const { data, error } = await client.from("seasons").select("*").eq('team_id', myTeam.value).order('start_date', {ascending: false});
            if (error) console.error("Error loading seasons:", error.message);
            seasonsList.value = data || [];
            // Auto-select whichever season's range contains today, if any --
            // otherwise leave it on All-Time.
            if (!selectedSeasonId.value) {
                const today = getLocalTodayStr();
                const current = seasonsList.value.find(s => s.start_date <= today && s.end_date >= today);
                if (current) selectedSeasonId.value = current.id;
            }
        }

        async function addSeason() {
            if (!newSeasonName.value.trim() || !newSeasonStart.value || !newSeasonEnd.value) return alert("Fill out a name, start date, and end date.");
            const { error } = await client.from("seasons").insert({
                team_id: myTeam.value,
                name: newSeasonName.value.trim(),
                start_date: newSeasonStart.value,
                end_date: newSeasonEnd.value
            });
            if (error) return alert("Error adding season: " + error.message);
            newSeasonName.value = ''; newSeasonStart.value = ''; newSeasonEnd.value = '';
            showNewSeasonForm.value = false;
            await loadSeasons();
            loadAttendanceSummary();
        }

        // Dashboard stat card: today's attendance % across the WHOLE
        // team (not scoped to a season or a single group) -- a simple,
        // separate query rather than reusing loadAttendanceSummary,
        // since that one is season-scoped and this always means
        // literally today regardless of what season is selected
        // elsewhere in the app.
        const todayAttendancePercent = ref(null);
        async function loadTodayAttendanceSummary() {
            const swimmerIds = swimmers.value.map(s => s.id);
            if (!swimmerIds.length) { todayAttendancePercent.value = null; return; }
            const { data, error } = await client.from("attendance").select("status")
                .eq('team_id', myTeam.value)
                .in('swimmer_id', swimmerIds)
                .eq('practice_date', getLocalTodayStr());
            if (error) { console.error("Error loading today's attendance:", error.message); return; }
            const rows = data || [];
            const present = rows.filter(r => r.status === 'present' || r.status === 'excused').length;
            todayAttendancePercent.value = rows.length > 0 ? Math.round((present / rows.length) * 100) : null;
        }

        // Per-group breakdown of TODAY's attendance specifically -- resets
        // naturally each day since it's always scoped to getLocalTodayStr(),
        // separate from groupAttendanceSummary which is the season/all-time
        // average. Modeled directly on loadTodayAttendanceSummary above,
        // just broken out per group instead of one team-wide number.
        const todayAttendanceByGroup = ref({});
        async function loadTodayAttendanceByGroup() {
            const swimmerIds = swimmers.value.map(s => s.id);
            if (!swimmerIds.length) { todayAttendanceByGroup.value = {}; return; }
            const { data, error } = await client.from("attendance").select("status, swimmer_id")
                .eq('team_id', myTeam.value)
                .in('swimmer_id', swimmerIds)
                .eq('practice_date', getLocalTodayStr());
            if (error) { console.error("Error loading today's attendance by group:", error.message); return; }
            const rows = data || [];
            const swimmerGroupMap = {};
            swimmers.value.forEach(s => { swimmerGroupMap[s.id] = s.group_name; });
            const byGroup = {};
            rows.forEach(r => {
                const g = swimmerGroupMap[r.swimmer_id];
                if (!g) return;
                if (!byGroup[g]) byGroup[g] = { present: 0, total: 0 };
                byGroup[g].total++;
                if (r.status === 'present' || r.status === 'excused') byGroup[g].present++;
            });
            const result = {};
            Object.keys(byGroup).forEach(g => {
                result[g] = byGroup[g].total > 0 ? Math.round((byGroup[g].present / byGroup[g].total) * 100) : null;
            });
            todayAttendanceByGroup.value = result;
        }

        async function loadAttendanceSummary(scopeToGroup = null) {
            const relevantSwimmers = scopeToGroup ? swimmers.value.filter(s => s.group_name === scopeToGroup) : swimmers.value;
            const swimmerIds = relevantSwimmers.map(s => s.id);
            if(!swimmerIds.length) {
                if (scopeToGroup) {
                    // Only clear this one group's slice, leave the rest of the map intact.
                    const trimmed = { ...swimmerAttendancePercent.value };
                    swimmers.value.filter(s => s.group_name === scopeToGroup).forEach(s => delete trimmed[s.id]);
                    swimmerAttendancePercent.value = trimmed;
                    groupAttendanceSummary.value = { ...groupAttendanceSummary.value, [scopeToGroup]: null };
                } else {
                    swimmerAttendancePercent.value = {}; groupAttendanceSummary.value = {};
                }
                return;
            }

            // Scoped to the selected season's date range, if one is picked --
            // otherwise it's a true all-time running total. Switching to a
            // new season just changes which window of records get counted;
            // nothing is ever deleted.
            const selectedSeason = seasonsList.value.find(s => s.id === selectedSeasonId.value);
            let query = client.from("attendance").select("*")
                .eq('team_id', myTeam.value)
                .in('swimmer_id', swimmerIds)
                .lte('practice_date', getLocalTodayStr());
            if (selectedSeason) {
                query = query.gte('practice_date', selectedSeason.start_date).lte('practice_date', selectedSeason.end_date);
            }
            const { data, error } = await query;
            if(error) { alert("Error loading attendance summary: " + error.message); return; }

            const rows = data || [];

            // A day with no record for a swimmer is neutral -- it just
            // doesn't count toward their total at all, not present, not
            // absent, simply not factored in.
            const perSwimmer = scopeToGroup ? { ...swimmerAttendancePercent.value } : {};
            relevantSwimmers.forEach(s => {
                const sRows = rows.filter(r => r.swimmer_id === s.id);
                const present = sRows.filter(r => r.status === 'present' || r.status === 'excused').length;
                const total = sRows.length;
                perSwimmer[s.id] = total > 0 ? Math.round((present / total) * 100) : null;
            });
            swimmerAttendancePercent.value = perSwimmer;

            const groupNames = scopeToGroup ? [scopeToGroup] : [...new Set(swimmers.value.map(s => s.group_name).filter(Boolean))];
            const perGroup = scopeToGroup ? { ...groupAttendanceSummary.value } : {};
            groupNames.forEach(g => {
                const idsInGroup = relevantSwimmers.filter(s => s.group_name === g).map(s => s.id);
                const groupRows = rows.filter(r => idsInGroup.includes(r.swimmer_id));
                const present = groupRows.filter(r => r.status === 'present' || r.status === 'excused').length;
                const total = groupRows.length;
                perGroup[g] = total > 0 ? Math.round((present / total) * 100) : null;
            });
            groupAttendanceSummary.value = perGroup;
        }

        // Season history modal for one swimmer -- click a name in the
        // marking list to see every day they actually have a record for
        // within the currently selected season (or all-time), and edit
        // any past day directly. Days with no record simply don't show
        // up here, same as they don't count toward the percentage.
        async function openSwimmerHistory(swimmer) {
            showSwimmerHistoryFor.value = swimmer;
            const selectedSeason = seasonsList.value.find(s => s.id === selectedSeasonId.value);
            let query = client.from("attendance").select("*")
                .eq('team_id', myTeam.value)
                .eq('swimmer_id', swimmer.id)
                .lte('practice_date', getLocalTodayStr());
            if (selectedSeason) {
                query = query.gte('practice_date', selectedSeason.start_date).lte('practice_date', selectedSeason.end_date);
            }
            const { data, error } = await query.order('practice_date', { ascending: false });
            if (error) { alert("Error loading history: " + error.message); return; }
            swimmerHistoryRecords.value = data || [];
        }

        function closeSwimmerHistory() {
            showSwimmerHistoryFor.value = null;
            swimmerHistoryRecords.value = [];
        }

        const showSwimmerTopTimesFor = ref(null);
        function openSwimmerTopTimesModal(swimmer) {
            showSwimmerTopTimesFor.value = swimmer;
            loadSwimmerTopTimes(swimmer.id);
        }
        function closeSwimmerTopTimesModal() {
            showSwimmerTopTimesFor.value = null;
            swimmerTopTimes.value = [];
        }

        async function updateHistoricalAttendance(record, status) {
            const { error } = await client.from("attendance").update({ status }).eq('id', record.id);
            if (error) { alert("Error updating attendance: " + error.message); return; }
            record.status = status;
            loadAttendanceSummary();
            // In case the edited day is today, keep the marking buttons in sync too.
            if (record.practice_date === attendanceDate.value) loadAttendanceForDate();
        }

        // ============================================================
        // TIME PARSING HELPERS (m:ss.hh <-> seconds, for meets)
        // ============================================================
        function parseTimeToSeconds(str) {
            if(!str) return null;
            str = str.trim();
            let m = str.match(/^(\d+):(\d+(?:\.\d+)?)$/);
            if(m) return parseInt(m[1]) * 60 + parseFloat(m[2]);
            let s = parseFloat(str);
            return isNaN(s) ? null : s;
        }

        // ============================================================
        // MEETS
        // ============================================================
        async function loadMeets() {
            const { data, error } = await client.from("meets").select("*").eq('team_id', myTeam.value).order('start_date', {ascending: true});
            if (error) console.error("Error loading meets:", error.message);
            meetsList.value = data || [];
        }

        const isCreatingMeet = ref(false);
        async function createMeet() {
            if(!newMeet.value.name || !newMeet.value.start_date) return alert("Meet name and start date required.");
            if (newMeet.value.end_date && newMeet.value.end_date < newMeet.value.start_date) {
                return alert("End date can't be before the start date.");
            }
            if (isCreatingMeet.value) return;
            isCreatingMeet.value = true;
            try {
                const payload = {
                    team_id: myTeam.value,
                    ...newMeet.value,
                    end_date: newMeet.value.end_date || null,
                };
                const { data, error } = await client.from("meets").insert(payload).select().single();
                if(error) return alert("Error creating meet: " + error.message);
                newMeet.value = { name: '', start_date: '', end_date: '', course: 'SCY', allow_opt_in_out: false, allow_parent_event_selection: true };
                // Stay on the Create Meet page, now showing the event
                // builder and export options for the meet just created --
                // the whole point is one continuous flow, not bouncing back
                // to the Meets list mid-setup.
                selectedMeet.value = data;
                await Promise.all([loadMeets(), loadMeetEvents(data.id)]);
            } finally {
                isCreatingMeet.value = false;
            }
        }

        async function deleteMeet(id) {
            if (!(myRole.value === 'owner' || myRole.value === 'admin')) return;
            if (!confirm("Permanently delete this meet? Its events, entries, and any uploaded results will be removed too.")) return;
            const wasPast = pastMeetsList.value.some(m => m.id === id);
            const { error } = await client.from("meets").delete().eq('id', id);
            if (error) return alert("Error deleting meet: " + error.message);
            if (selectedMeet.value?.id === id) { selectedMeet.value = null; currentView.value = wasPast ? 'past-meets' : 'meets'; }
            loadMeets();
        }

        async function updateMeetSetting(field, value) {
            const { error } = await client.from('meets').update({ [field]: value }).eq('id', selectedMeet.value.id);
            if (error) alert("Error updating setting: " + error.message);
        }

        // Holds the Settings-tab deadline inputs as datetime-local strings
        // (local time). Populated from the meet's stored UTC values when it
        // opens, saved back to UTC on demand. Date and time are kept as
        // separate fields per role so each gets its own input box.
        const meetDeadlineDraft = ref({ parentDate: '', parentTime: '', coachDate: '', coachTime: '' });
        // Split a stored UTC ISO timestamp into local-time date ('YYYY-MM-DD')
        // and time ('HH:MM') parts for the two separate input boxes.
        function isoToLocalDate(iso) {
            if (!iso) return '';
            const d = new Date(iso);
            const pad = (n) => String(n).padStart(2, '0');
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        }
        function isoToLocalTime(iso) {
            if (!iso) return '';
            const d = new Date(iso);
            const pad = (n) => String(n).padStart(2, '0');
            return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
        }
        // Combine a separate date box and time box into one UTC ISO string.
        // No date means no deadline (null). A date with no time defaults to
        // 23:59 local -- a deadline "on the 30th" naturally means end of
        // that day, not midnight at its very start.
        function combineDateTimeToIso(dateStr, timeStr) {
            if (!dateStr) return null;
            const t = timeStr || '23:59';
            return new Date(`${dateStr}T${t}`).toISOString();
        }
        async function saveMeetDeadlines() {
            const p = combineDateTimeToIso(meetDeadlineDraft.value.parentDate, meetDeadlineDraft.value.parentTime);
            const c = combineDateTimeToIso(meetDeadlineDraft.value.coachDate, meetDeadlineDraft.value.coachTime);
            if (p && c && new Date(c) <= new Date(p)) {
                return alert("Coach entry deadline must be after the parent entry deadline.");
            }
            const { error } = await client.from('meets').update({
                parent_entry_deadline: p,
                coach_entry_deadline: c,
            }).eq('id', selectedMeet.value.id);
            if (error) return alert("Error saving deadlines: " + error.message);
            selectedMeet.value.parent_entry_deadline = p;
            selectedMeet.value.coach_entry_deadline = c;
            alert("Deadlines saved.");
        }

        async function openMeetDetail(meet) {
            selectedMeet.value = meet;
            meetDetailTab.value = 'events';
            currentView.value = 'meet-detail';
            meetDeadlineDraft.value = {
                parentDate: isoToLocalDate(meet.parent_entry_deadline),
                parentTime: isoToLocalTime(meet.parent_entry_deadline),
                coachDate: isoToLocalDate(meet.coach_entry_deadline),
                coachTime: isoToLocalTime(meet.coach_entry_deadline),
            };
            isPageLoading.value = true;
            try {
                await Promise.all([loadSwimmers(), loadMeetEvents(meet.id), loadMeetEntries(meet.id), loadMeetParticipation(meet.id), loadMeetResults(meet.id)]);
            } finally {
                isPageLoading.value = false;
            }
        }

        async function loadMeetEvents(meetId) {
            const { data, error } = await client.from("meet_events").select("*").eq('meet_id', meetId).order('event_number', {ascending: true});
            if (error) console.error("Error loading meet events:", error.message);
            meetEventsList.value = data || [];
        }

        // Display helpers for the event list -- convert stored codes to
        // readable labels.
        function genderLabel(g) {
            return g === 'M' ? 'Boys' : g === 'F' ? 'Girls' : g === 'X' ? 'Mixed' : g;
        }
        function ageRangeLabel(min, max) {
            if (min && max) return `${min}-${max}`;
            if (max && !min) return `${max} & Under`;
            if (min && !max) return `${min} & Over`;
            return '';
        }

        async function addMeetEvent() {
            const ev = newMeetEvent.value;
            if(!ev.distance || !ev.stroke) return alert("Distance and stroke required.");
            const { error } = await client.from("meet_events").insert({
                meet_id: selectedMeet.value.id,
                event_number: ev.event_number || null,
                gender: ev.gender, distance: parseInt(ev.distance), stroke: ev.stroke,
                qual_time_seconds: parseTimeToSeconds(ev.qual_time)
            });
            if(error) return alert("Error adding event: " + error.message);
            newMeetEvent.value = { event_number: '', gender: 'M', distance: '', stroke: 'Free', qual_time: '' };
            loadMeetEvents(selectedMeet.value.id);
        }

        async function deleteMeetEvent(id) {
            if(!confirm("Remove this event?")) return;
            await client.from("meet_events").delete().eq('id', id);
            loadMeetEvents(selectedMeet.value.id);
        }

        async function loadMeetResults(meetId) {
            const { data, error } = await client.from("swim_times").select("*").eq('meet_id', meetId);
            if (error) { console.error("Error loading meet results:", error.message); return; }
            meetResultsList.value = data || [];
        }

        async function addMeetResult(eventId) {
            if (!(myRole.value === 'owner' || myRole.value === 'admin')) return;
            const swimmerId = newResultSwimmerId.value[eventId];
            const timeStr = newResultTime.value[eventId];
            if (!swimmerId || !timeStr) return alert("Select a swimmer and enter a time.");
            const timeSeconds = parseTimeToSeconds(timeStr);
            if (timeSeconds == null) return alert("Enter a valid time like 1:05.23 or 28.45.");
            const ev = meetEventsList.value.find(e => e.id === eventId);
            if (!ev) return;
            if (isAddingResult.value) return;
            isAddingResult.value = true;
            try {
                const { error } = await client.from("swim_times").insert({
                    team_id: myTeam.value, swimmer_id: swimmerId,
                    distance: ev.distance, stroke: ev.stroke, course: selectedMeet.value.course,
                    time_seconds: timeSeconds, swim_date: selectedMeet.value.start_date,
                    meet_name: selectedMeet.value.name, meet_id: selectedMeet.value.id, meet_event_id: eventId,
                    source: 'coach_verified'
                });
                if (error) return alert("Error adding result: " + error.message);
                newResultSwimmerId.value[eventId] = '';
                newResultTime.value[eventId] = '';
                await loadMeetResults(selectedMeet.value.id);
            } finally {
                isAddingResult.value = false;
            }
        }

        async function deleteMeetResult(id) {
            if (!(myRole.value === 'owner' || myRole.value === 'admin')) return;
            if (!confirm("Remove this result?")) return;
            const { error } = await client.from("swim_times").delete().eq('id', id);
            if (error) return alert("Error removing result: " + error.message);
            loadMeetResults(selectedMeet.value.id);
        }

        async function loadMeetEntries(meetId) {
            const { data, error } = await client.from("meet_entries").select("*").eq('meet_id', meetId);
            if (error) console.error("Error loading meet entries:", error.message);
            meetEntriesList.value = data || [];
        }

        const pendingEntriesCount = computed(() => meetEntriesList.value.filter(e => e.status === 'pending_coach_approval').length);

        function swimmerName(id) {
            const s = swimmers.value.find(x => x.id === id);
            return s ? `${s.first_name} ${s.last_name}` : 'Unknown Swimmer';
        }

        function eventLabel(id) {
            const e = meetEventsList.value.find(x => x.id === id);
            return e ? `#${e.event_number || '?'} ${e.gender} ${e.distance} ${e.stroke}` : 'Unknown Event';
        }

        async function approveMeetEntry(entryId) {
            if (coachEntryDeadlinePassed.value) return alert("The coach entry deadline for this meet has passed.");
            const { data: { user: freshUser } } = await client.auth.getUser();
            const typedTime = overrideTimes.value[entryId];
            const payload = { status: 'approved', approved_by: freshUser?.id };
            if(typedTime) payload.seed_time_seconds = parseTimeToSeconds(typedTime);
            const { error } = await client.from("meet_entries").update(payload).eq('id', entryId);
            if(error) return alert("Error approving entry: " + error.message);
            loadMeetEntries(selectedMeet.value.id);
        }

        async function declineMeetEntry(entryId) {
            if (coachEntryDeadlinePassed.value) return alert("The coach entry deadline for this meet has passed.");
            const { data: { user: freshUser } } = await client.auth.getUser();
            await client.from("meet_entries").update({ status: 'declined', approved_by: freshUser?.id }).eq('id', entryId);
            loadMeetEntries(selectedMeet.value.id);
        }

        // ============================================================
        // PARENT PORTAL
        // ============================================================
        async function loadMyLinkedSwimmers() {
            const { data: { user: freshUser } } = await client.auth.getUser();
            let ids = [];
            if (isAthlete.value) {
                const { data: own } = await client.from("swimmers").select("id").eq('athlete_user_id', freshUser?.id).maybeSingle();
                if (own) ids = [own.id];
            } else {
                const { data: links } = await client.from("parent_links").select("swimmer_id").eq('parent_user_id', freshUser?.id);
                ids = (links || []).map(l => l.swimmer_id);
            }
            if (ids.length) {
                const { data } = await client.from("swimmers").select("*").in('id', ids).order('last_name', { ascending: true });
                myLinkedSwimmers.value = data || [];
                loadSeasons();
                loadMyLinkedSwimmerAttendance();
            } else {
                myLinkedSwimmers.value = [];
            }
            loadPublicWorkouts();
        }

        const publicWorkouts = ref([]);
        async function loadPublicWorkouts() {
            const { data, error } = await client.from('workouts').select('*').eq('team_id', myTeam.value).eq('visibility', 'public').order('practice_date', { ascending: false }).limit(20);
            if (error) { console.error(error.message); return; }
            publicWorkouts.value = data || [];
        }

        async function loadMyLinkedSwimmerAttendance() {
            const swimmerIds = myLinkedSwimmers.value.map(s => s.id);
            if (!swimmerIds.length) return;
            const selectedSeason = seasonsList.value.find(s => s.id === selectedSeasonId.value);
            let query = client.from("attendance").select("*").in('swimmer_id', swimmerIds).lte('practice_date', getLocalTodayStr());
            if (selectedSeason) query = query.gte('practice_date', selectedSeason.start_date).lte('practice_date', selectedSeason.end_date);
            const { data, error } = await query;
            if (error) { console.error("Error loading attendance:", error.message); return; }
            const rows = data || [];
            const perSwimmer = { ...swimmerAttendancePercent.value };
            myLinkedSwimmers.value.forEach(s => {
                const sRows = rows.filter(r => r.swimmer_id === s.id);
                const present = sRows.filter(r => r.status === 'present' || r.status === 'excused').length;
                const total = sRows.length;
                perSwimmer[s.id] = total > 0 ? Math.round((present / total) * 100) : null;
            });
            swimmerAttendancePercent.value = perSwimmer;
        }

        async function openParentMeetEntry(meet, swimmer) {
            parentMeetEntryTarget.value = { meet, swimmer };
            const { data: events } = await client.from("meet_events").select("*").eq('meet_id', meet.id).order('event_number', {ascending: true});
            parentMeetEntryEvents.value = events || [];
            const { data: entries } = await client.from("meet_entries").select("*").eq('meet_id', meet.id).eq('swimmer_id', swimmer.id);
            parentMeetEntries.value = entries || [];
            const { data: participation } = await client.from("meet_participation").select("*").eq('meet_id', meet.id).eq('swimmer_id', swimmer.id).maybeSingle();
            parentMeetParticipation.value = participation?.status || 'undeclared';
        }

        function entryExistsFor(eventId) {
            return parentMeetEntries.value.some(e => e.meet_event_id === eventId);
        }

        function entryStatusFor(eventId) {
            const e = parentMeetEntries.value.find(x => x.meet_event_id === eventId);
            return e ? e.status : null;
        }

        async function requestMeetEntry(event) {
            if (parentEntryDeadlinePassed.value) return alert("The entry deadline for this meet has passed.");
            const { swimmer, meet } = parentMeetEntryTarget.value;
            const { error } = await client.from("meet_entries").insert({
                meet_id: meet.id, meet_event_id: event.id, swimmer_id: swimmer.id
            });
            if(error) return alert("Error requesting entry: " + error.message);
            openParentMeetEntry(meet, swimmer);
        }

        // ============================================================
        // SMART IMPORT — reuses the same AI backend the PDF workout
        // importer already calls. Reads whatever file is uploaded, asks
        // the AI to classify + structure it, then shows an editable
        // preview. Nothing writes to real tables until "Confirm Import".
        // ============================================================
        // Set right before opening the file picker, read by
        // handleGenericImport -- lets it know this is a results import for
        // a specific meet (so it can filter to our own roster and tag
        // records with the right meet_id) rather than the generic,
        // unscoped import path.
        const importContext = ref(null);
        const detectedImportTeams = ref([]);
        const pendingImportText = ref('');
        const pendingImportFileName = ref('');
        const pendingImportFormat = ref('');
        function triggerGenericImportUpload(context = null) {
            importContext.value = context;
            document.getElementById('genericImportUpload').click();
        }

        function resetImport() {
            importState.value = { status: 'idle', message: '' };
            importPreview.value = { detected_type: '', records: [] };
            importColumns.value = [];
            importContext.value = null;
            detectedImportTeams.value = [];
            pendingImportText.value = '';
            pendingImportFileName.value = '';
            pendingImportFormat.value = '';
        }

        async function extractPdfTextGeneric(file) {
            const pdfjsLib = window['pdfjs-dist/build/pdf'];
            pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
            const arrayBuffer = await file.arrayBuffer();
            const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
            let fullText = "";
            for (let i = 1; i <= pdf.numPages; i++) {
                const page = await pdf.getPage(i);
                const textContent = await page.getTextContent();
                fullText += "\n" + textContent.items.map(item => item.str).join(" ");
            }
            return fullText;
        }

        async function extractExcelTextGeneric(file) {
            const arrayBuffer = await file.arrayBuffer();
            const wb = XLSX.read(arrayBuffer, { type: 'array' });
            let out = "";
            wb.SheetNames.forEach(name => {
                out += `\n--- SHEET: ${name} ---\n` + XLSX.utils.sheet_to_csv(wb.Sheets[name]);
            });
            return out;
        }

        // Hy-Tek Meet Manager .ev3 export -- semicolon-delimited, verified
        // field-by-field against real exported files. F (Medley Relay) is
        // inherently a relay regardless of the I/R field's own value in
        // some exports -- checking stroke code first avoids misreading
        // those rows as individual events. A distance of 0 shows up for
        // medley relays in some exports; flagged for the AI/preview
        // rather than guessed at, since assuming a specific yardage could
        // be wrong for a different meet.
        function parseHyTekEv3(text) {
            const lines = text.split(/\r?\n/).filter(l => l.trim());
            if (!lines.length) return null;
            const header = lines[0].split(';');
            const STROKE = { A: 'Freestyle', B: 'Backstroke', C: 'Breaststroke', D: 'Butterfly', E: 'IM', F: 'Medley Relay' };
            // Database's meet_events_gender_check constraint requires
            // exactly 'M', 'F', or 'X' -- mapped directly here so this
            // field never depends on the AI correctly translating full
            // words back into the required codes.
            const GENDER = { G: 'F', B: 'M', X: 'X' };
            const events = [];
            for (const line of lines.slice(1)) {
                const f = line.split(';');
                if (f.length < 10) continue;
                const [evNum, , , , ir, gen, , ageCode, dist, stroke] = f;
                const isRelay = ir === 'R' || stroke === 'F';
                events.push({
                    event_number: evNum,
                    gender: GENDER[gen] || gen,
                    distance: dist === '0' ? null : dist,
                    distance_flag: dist === '0' ? 'Source file shows 0 for this event -- verify actual distance before importing' : null,
                    stroke: STROKE[stroke] || stroke,
                    is_relay: isRelay,
                    age_code: ageCode
                });
            }
            return { meet_name: header[0], location: header[1], date: header[2], events };
        }

        async function extractZipMeetEvents(file) {
            const zip = await JSZip.loadAsync(file);
            const names = Object.keys(zip.files);
            const ev3Name = names.find(n => n.toLowerCase().endsWith('.ev3'));
            const hyvName = names.find(n => n.toLowerCase().endsWith('.hyv'));
            const targetName = ev3Name || hyvName;
            if (!targetName) throw new Error("This zip doesn't contain a Hy-Tek .ev3 or .hyv meet events file.");

            const rawText = await zip.files[targetName].async('text');
            if (!ev3Name) {
                // .hyv only (older export) -- not deterministically parsed,
                // hand the raw text to the AI same as before. No structured
                // meet info available from this path.
                importDetectedMeetInfo.value = null;
                return rawText;
            }
            const parsed = parseHyTekEv3(rawText);
            if (!parsed) throw new Error("Couldn't read the event file inside this zip.");

            // Captured deterministically from the file itself, not the AI --
            // this is what lets confirmImport auto-create the meet instead
            // of requiring one to already be open.
            importDetectedMeetInfo.value = {
                name: parsed.meet_name || 'Imported Meet',
                location: parsed.location || null,
                start_date: parseHyTekDate(parsed.date)
            };

            let summary = `Meet: ${parsed.meet_name}\nLocation: ${parsed.location}\nDate: ${parsed.date}\n\nEvents:\n`;
            parsed.events.forEach(e => {
                summary += `Event ${e.event_number}: ${e.gender} ${e.distance || '(distance unknown)'} ${e.stroke} (${e.is_relay ? 'Relay' : 'Individual'})`;
                if (e.distance_flag) summary += `  [WARNING: ${e.distance_flag}]`;
                summary += `\n`;
            });
            return summary;
        }

        // Hy-Tek dates are MM/DD/YYYY -- converts to the YYYY-MM-DD format
        // the database's date columns expect.
        function parseHyTekDate(dateStr) {
            if (!dateStr) return null;
            const m = dateStr.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
            if (!m) return null;
            const [, mo, day, yr] = m;
            return `${yr}-${mo.padStart(2, '0')}-${day.padStart(2, '0')}`;
        }

        // Dedicated, deterministic pre-extraction for Hy-Tek .hy3 results
        // files. This exists because the generic AI-classification path
        // below truncates raw file text to 30,000 characters -- fine for
        // most imports, but a real multi-team meet results file can run
        // 500KB+ and contain 1,000+ individual results, so truncation
        // would silently drop the vast majority of swimmers. This function
        // walks every line with simple, verified regex matching (tested
        // against a real 672KB/1,994-result file until it captured 100% of
        // records) and produces a compact summary covering the ENTIRE
        // file, which then gets sent to the AI instead of raw text --
        // guaranteeing complete coverage regardless of file size, while
        // still leaning on the AI for the genuinely ambiguous part (what
        // "50A" vs "50B" actually means in eventcode terms).
        // Lists every team present in a Hy-Tek .hy3 file with a swimmer
        // count each, using fixed column positions (verified against a
        // real 27-team file) rather than whitespace splitting -- a team
        // name that runs right up against the next column with no gap
        // (e.g. "City Of Hialeah Storm Swim TeaCity Of Hialeah") or a
        // hyphenated code ("UN-03") both break a whitespace-based split,
        // but column positions don't care where the actual words fall.
        function extractHy3Teams(text) {
            const lines = text.split('\n');
            const teams = [];
            let current = null;
            for (let rawLine of lines) {
                const line = rawLine.replace(/\r$/, '');
                if (!line) continue;
                const rtype = line.slice(0, 2);
                if (rtype === 'C1') {
                    if (current) teams.push(current);
                    current = { code: line.substring(2, 7).trim(), name: line.substring(7, 37).trim(), swimmerCount: 0 };
                } else if (rtype === 'D1' && current) {
                    current.swimmerCount++;
                }
            }
            if (current) teams.push(current);
            return teams;
        }

        function extractHy3ResultRecords(text, rosterFilter = null, teamCodeFilter = null) {
            const lines = text.split('\n');
            let currentSwimmer = null, currentTeamCode = null, currentTeamName = null, pending = null;
            const records = [];
            const scratchedSwimmers = new Set();
            // When importing for a specific meet, only our own team's
            // swimmers matter -- filtering here (not after the AI call)
            // means a 27-team meet file never sends 26 teams' worth of
            // irrelevant data to the AI at all, cutting payload size and
            // cost, and avoiding any risk of the AI's own response being
            // truncated by having to echo back ~2,000 records.
            // Normalizes whitespace and builds both a full "last, first"
            // key and a looser "last, first-word-of-first-name" key --
            // Hy-Tek exports sometimes include a middle initial or extra
            // token in the first-name field that our own roster doesn't
            // store, and a strict exact match would silently drop that
            // swimmer's real results entirely rather than matching them.
            const norm = s => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
            const rosterNamesFull = rosterFilter
                ? new Set(rosterFilter.map(s => norm(`${s.last_name}, ${s.first_name}`)))
                : null;
            const rosterNamesLoose = rosterFilter
                ? new Set(rosterFilter.map(s => norm(`${s.last_name}, ${(s.first_name || '').split(' ')[0]}`)))
                : null;
            for (let rawLine of lines) {
                const line = rawLine.replace(/\r$/, '');
                if (!line) continue;
                const rtype = line.slice(0, 2);
                if (rtype === 'C1') {
                    currentTeamCode = line.substring(2, 7).trim();
                    currentTeamName = line.substring(7, 37).trim();
                } else if (rtype === 'D1') {
                    // A specific team was chosen -- skip parsing swimmers
                    // from every other team entirely rather than
                    // extracting everyone and filtering after the fact.
                    if (teamCodeFilter && currentTeamCode !== teamCodeFilter) { currentSwimmer = null; continue; }
                    const m = line.match(/^D1([MF])\s*(\d+)([A-Za-z'-]+)\s{2,}([A-Za-z'-. ]+?)\s{2,}/);
                    if (m) currentSwimmer = { gender: m[1], last: m[3].trim(), first: m[4].trim(), team: currentTeamName };
                } else if (rtype === 'E1') {
                    if (teamCodeFilter && currentTeamCode !== teamCodeFilter) { pending = null; continue; }
                    const m = line.match(/\s(\d{2,4}[A-Z])\s/);
                    const swimmerName = currentSwimmer ? `${currentSwimmer.last}, ${currentSwimmer.first}` : null;
                    let inRoster = !rosterNamesFull;
                    if (!inRoster && swimmerName) {
                        const full = norm(swimmerName);
                        const loose = norm(`${currentSwimmer.last}, ${(currentSwimmer.first || '').split(' ')[0]}`);
                        inRoster = rosterNamesFull.has(full) || rosterNamesLoose.has(loose);
                    }
                    pending = inRoster ? {
                        swimmer: swimmerName,
                        gender: currentSwimmer ? currentSwimmer.gender : null,
                        team: currentSwimmer ? currentSwimmer.team : null,
                        event_code: m ? m[1] : null,
                    } : null;
                } else if (rtype === 'E2' && pending) {
                    // P = prelim, F = finals -- both contain a real result;
                    // seconds can run 1-4 digits (a DQ/no-show shows as a
                    // single-digit "0.00", long-distance events like 800/1500
                    // free legitimately exceed 1000 seconds with no colon).
                    const m = line.match(/^E2[PF]\s+(\d{1,2}:)?(\d{1,4}\.\d{2})([A-Z])?/);
                    const timeStr = m ? ((m[1] || '') + m[2]) : null;
                    if (timeStr && timeStr !== '0.00') {
                        pending.time = timeStr;
                        records.push(pending);
                    } else if (timeStr === '0.00' && pending.swimmer) {
                        // A genuine scratch/DQ/no-show, not a bug -- but this
                        // needs to stay visible. A roster swimmer whose every
                        // event scratched looks identical to a real matching
                        // failure if this just silently produces nothing.
                        scratchedSwimmers.add(pending.swimmer);
                    }
                    pending = null;
                }
            }
            return { records, scratchedSwimmers: [...scratchedSwimmers] };
        }

        // Lists every team in a Hy-Tek .cl2 file with a swimmer count --
        // same purpose as extractHy3Teams, different column layout. The
        // team-code slot here is genuinely 4 characters wide (verified
        // against all 27 teams in a real file); a 5-character code
        // ("UN-03") overflows it by one character, which is a known,
        // minor, single-team edge case -- the team name itself still
        // extracts correctly even when that happens.
        function extractCl2Teams(text) {
            const lines = text.split('\n');
            const teams = [];
            let current = null;
            let swimmerNames = new Set();
            for (let rawLine of lines) {
                const line = rawLine.replace(/\r$/, '');
                if (!line) continue;
                const rtype = line.slice(0, 2);
                if (rtype === 'C1') {
                    if (current) { current.swimmerCount = swimmerNames.size; teams.push(current); }
                    current = { code: line.substring(13, 17).trim(), name: line.substring(17, 47).trim(), swimmerCount: 0 };
                    swimmerNames = new Set();
                } else if (line.slice(0, 3) === 'D01' && current) {
                    // Track distinct swimmer names, not D01 lines -- one
                    // swimmer generates one D01 line per event they're
                    // entered in, so counting lines directly overcounts
                    // by however many events each swimmer has.
                    swimmerNames.add(line.substring(11, 39).trim());
                }
            }
            if (current) { current.swimmerCount = swimmerNames.size; teams.push(current); }
            return teams;
        }

        // Extracts results from a Hy-Tek .cl2 file. Structurally simpler
        // than .hy3 -- each swimmer-event-result is one self-contained
        // "D01" line (name, birthdate, event code, date, and both seed
        // and final time all on the same line), rather than .hy3's split
        // across separate D1/E1/E2 records. Column positions verified
        // character-by-character against a real 1,486-result file until
        // every field extracted cleanly; the trailing time portion uses a
        // regex (widened window, taking the last match found) rather than
        // a fixed slice, since its width genuinely varies with whether a
        // time needs an "M:" prefix, and some records only ever recorded
        // one time (no seed), not two.
        function extractCl2ResultRecords(text, rosterFilter = null, teamCodeFilter = null) {
            const lines = text.split('\n');
            let currentTeamCode = null, currentTeamName = null;
            const records = [];
            const scratchedSwimmers = new Set();
            const norm = s => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
            const rosterNamesFull = rosterFilter
                ? new Set(rosterFilter.map(s => norm(`${s.last_name}, ${s.first_name}`)))
                : null;
            const rosterNamesLoose = rosterFilter
                ? new Set(rosterFilter.map(s => norm(`${s.last_name}, ${(s.first_name || '').split(' ')[0]}`)))
                : null;
            const timePattern = /(\d{1,2}:)?(\d{1,4}\.\d{2})([A-Z])?/g;
            for (let rawLine of lines) {
                const line = rawLine.replace(/\r$/, '');
                if (!line) continue;
                const rtype = line.slice(0, 2);
                if (rtype === 'C1') {
                    currentTeamCode = line.substring(13, 17).trim();
                    currentTeamName = line.substring(17, 47).trim();
                } else if (rtype === 'D0' && line.slice(0, 3) === 'D01') {
                    if (teamCodeFilter && currentTeamCode !== teamCodeFilter) continue;
                    const rawName = line.substring(11, 39).trim();
                    if (!rawName.includes(',')) continue;
                    const [lastPart, firstPart] = rawName.split(',').map(p => p.trim());
                    let inRoster = !rosterNamesFull;
                    if (!inRoster) {
                        const full = norm(rawName);
                        const loose = norm(`${lastPart}, ${(firstPart || '').split(' ')[0]}`);
                        inRoster = rosterNamesFull.has(full) || rosterNamesLoose.has(loose);
                    }
                    if (!inRoster) continue;
                    const eventCode = line.substring(67, 72).trim();
                    const trailing = line.substring(88, 140);
                    if (/\bDQ|\bNS|\bDNS|\bSCR/.test(trailing)) {
                        scratchedSwimmers.add(rawName);
                        continue;
                    }
                    const matches = [...trailing.matchAll(timePattern)];
                    if (!matches.length) continue;
                    const last = matches[matches.length - 1];
                    const timeStr = (last[1] || '') + last[2];
                    if (timeStr === '0.00') { scratchedSwimmers.add(rawName); continue; }
                    records.push({ swimmer: rawName, team: currentTeamName, event_code: eventCode, time: timeStr });
                }
            }
            return { records, scratchedSwimmers: [...scratchedSwimmers] };
        }

        // Maps a .cl2 numeric event code (e.g. "501", "1001", "1002") to
        // distance + stroke -- cross-referenced against the same swimmer's
        // events in the .hy3 file for this exact meet: cl2's trailing
        // digit (1, 2, 3...) lines up consistently with hy3's letter
        // suffix (A, B, C...) for every matching event, so this reuses
        // the identical stroke convention rather than inventing a
        // separate, unverified one.
        function parseCl2EventCode(code) {
            if (!code) return { distance: 0, stroke: 'Free' };
            const m = code.match(/^(\d+)(\d)$/);
            if (!m) return { distance: 0, stroke: 'Free' };
            // The code is [distance][stroke-digit] with no separator --
            // (\d+) greedily consumes everything except the final digit,
            // which becomes the stroke code.
            const strokeMap = { '1': 'Free', '2': 'Back', '3': 'Breast', '4': 'Fly', '5': 'IM' };
            return { distance: parseInt(m[1]) || 0, stroke: strokeMap[m[2]] || 'Free' };
        }
        // distance + stroke deterministically -- verified against every
        // distinct code actually present in a real meet file (50/100/200/
        // 400/800/1500, A-E). This used to be sent to the AI to interpret,
        // but that meant echoing back every single record through an AI
        // call just to apply this same fixed lookup table -- expensive
        // enough on a large roster match that it could exhaust the edge
        // function's resource limit entirely (HTTP 546). A straight
        // lookup needs no AI at all.
        function parseHy3EventCode(code) {
            if (!code) return { distance: 0, stroke: 'Free' };
            const m = code.match(/^(\d+)([A-Z])$/);
            if (!m) return { distance: 0, stroke: 'Free' };
            const strokeMap = { A: 'Free', B: 'Back', C: 'Breast', D: 'Fly', E: 'IM' };
            return { distance: parseInt(m[1]), stroke: strokeMap[m[2]] || 'Free' };
        }

        async function handleGenericImport(event) {
            const file = event.target.files[0];
            if(!file) return;
            importDetectedMeetInfo.value = null;
            importState.value = { status: 'reading', message: 'Reading file...' };

            try {
                const ext = file.name.split('.').pop().toLowerCase();
                let text = '';
                if(ext === 'pdf') text = await extractPdfTextGeneric(file);
                else if(['xlsx','xls'].includes(ext)) text = await extractExcelTextGeneric(file);
                else if(ext === 'zip') text = await extractZipMeetEvents(file);
                else text = await file.text();

                if (ext === 'hy3' || ext === 'cl2') {
                    // Show every team actually present in the file rather
                    // than assuming which one to pull -- a real meet file
                    // can hold dozens of teams, and defaulting to only
                    // "our own roster" would mean the software could never
                    // pull results for any team someone actually asks for.
                    // Both Hy-Tek formats share this same team-picker step;
                    // confirmTeamSelection below dispatches to the right
                    // extraction logic based on which format this was.
                    const teams = ext === 'hy3' ? extractHy3Teams(text) : extractCl2Teams(text);
                    if (!teams.length) throw new Error("Couldn't find any teams in this file.");
                    detectedImportTeams.value = teams;
                    pendingImportText.value = text;
                    pendingImportFileName.value = file.name;
                    pendingImportFormat.value = ext;
                    importState.value = { status: 'select-team', message: '' };
                    event.target.value = '';
                    return;
                }

                importState.value = { status: 'analyzing', message: 'Analyzing with AI...' };

                const prompt = `You are a data extraction engine for a swim team app. Classify the attached file content into exactly ONE of these types: "roster" (swimmer names/birthdates/groups), "times" (swim times/results, one row per swim: swimmer name, distance, stroke, course SCY/SCM/LCM, time, date, meet name), "meet_events" (a meet's event list: event number, gender, distance, stroke, age range, qualifying time), or "attendance" (swimmer name, date, present/absent). For meet_events records specifically, the "gender" field MUST be exactly "M", "F", or "X" (the database rejects anything else, including full words like "Boys"/"Girls"/"Male"/"Female" -- convert to the single-letter code). If the content is already a pre-parsed "Events:" summary from a Hy-Tek .ev3 file, use it directly as meet_events records -- carry over any [WARNING: ...] notes into a "warning" field on that record rather than guessing a real value. If the file is raw Hy-Tek CL2 fixed-width export (A0/B1/C1/D0/D3 style records), parse its record structure accordingly. Respond with ONLY a valid JSON object, no markdown, no intro text, in exactly this shape: {"detected_type": "roster|times|meet_events|attendance|unknown", "records": [ {...one object per row, using short lowercase snake_case keys appropriate to the type...} ]}. If you cannot confidently classify or parse the file, return {"detected_type": "unknown", "records": []}.`;
                const historyPayload = text.slice(0, 30000);
                const context = `Existing team groups: ${teamGroupsList.value.map(g=>g.name).join(', ') || 'none'}. Existing roster: ${swimmers.value.map(s=>s.first_name+' '+s.last_name).join(', ') || 'none yet'}.`;

                const { data: { session } } = await client.auth.getSession();
                const response = await fetch("https://nzrzcbxxqxwktocrmplg.supabase.co/functions/v1/generate-workout", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${session?.access_token || ''}`,
                        "apikey": "sb_publishable_IENWSv_n2kZ1yR2-VmV8ew_pljwvLdt"
                    },
                    body: JSON.stringify({ prompt, context, history: historyPayload })
                });
                if(!response.ok) throw new Error(`Server error ${response.status}`);
                const data = await response.json();

                let cleanStr = (data.result || '').replace(/```json/g, '').replace(/```/g, '').trim();
                const startIdx = cleanStr.indexOf('{');
                const endIdx = cleanStr.lastIndexOf('}');
                if(startIdx !== -1 && endIdx !== -1) cleanStr = cleanStr.substring(startIdx, endIdx + 1);

                let parsed;
                try { parsed = JSON.parse(cleanStr); }
                catch(e) { throw new Error("Couldn't understand this file's structure. Try a cleaner export, or enter this data manually."); }

                if(!parsed.records || !parsed.records.length) throw new Error("No recognizable data found in this file.");

                parsed.records.forEach(r => { r._include = true; });
                if (parsed.detected_type === 'roster') {
                    const sortKey = r => (r.last_name || (r.name ? r.name.split(' ').slice(-1)[0] : '') || r.first_name || '').toLowerCase();
                    parsed.records.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
                }
                importPreview.value = parsed;
                importColumns.value = Object.keys(parsed.records[0]).filter(k => k !== '_include');
                importState.value = { status: 'preview', message: '' };

            } catch(err) {
                importState.value = { status: 'error', message: err.message };
            }
            event.target.value = '';
        }

        // Runs after the team-picker step -- teamCode is either a specific
        // team's code (pull that team's swimmers directly, no roster
        // matching at all) or null (match against our own active roster
        // instead, the original behavior). Fully client-side for both
        // formats: extraction is deterministic regex/column matching
        // (verified against real files -- 1,994 results/27 teams for
        // .hy3, 1,486 results/27 teams for .cl2) and the event-code-to-
        // stroke conversion is a fixed lookup table for each -- no AI
        // interpretation needed for either step.
        async function confirmTeamSelection(teamCode) {
            try {
                importState.value = { status: 'analyzing', message: 'Extracting results...' };
                const text = pendingImportText.value;
                const isHy3 = pendingImportFormat.value === 'hy3';
                let rosterFilter = null;
                if (!teamCode) {
                    // "My own roster" -- force a fresh load rather than
                    // trust whatever's already in memory. Navigating to
                    // Past Meets only loads meets, never swimmers, so
                    // swimmers.value could be empty or, worse, still hold
                    // a previously-viewed team's roster if the coach
                    // switched teams without visiting a page that reloads
                    // it. Filtering against stale or wrong-team data would
                    // explain both unmatched swimmers and matches that
                    // don't belong to the current roster.
                    await loadSwimmers();
                    if (!swimmers.value.length) throw new Error("No active swimmers on your roster to match against -- add swimmers first, then import results.");
                    rosterFilter = swimmers.value;
                }
                const { records: extracted, scratchedSwimmers } = isHy3
                    ? extractHy3ResultRecords(text, rosterFilter, teamCode)
                    : extractCl2ResultRecords(text, rosterFilter, teamCode);
                if (!extracted.length) {
                    if (scratchedSwimmers.length) {
                        // Real swimmers were found and matched -- they just
                        // didn't have a completed race in this file
                        // (scratched/DQ'd/no-show on every entry). That's a
                        // genuinely different situation from a matching
                        // failure, and needs a different message.
                        throw new Error(`Found ${scratchedSwimmers.length} matching swimmer(s) (${scratchedSwimmers.join(', ')}), but every one of their events shows a scratch or no-show -- there's nothing to import for them from this meet.`);
                    }
                    throw new Error(teamCode ? "No results found for this team in this file." : "No matching results found in this file for your roster.");
                }
                const teamLabel = teamCode ? detectedImportTeams.value.find(t => t.code === teamCode)?.name : null;
                const records = extracted.map(r => {
                    const { distance, stroke } = isHy3 ? parseHy3EventCode(r.event_code) : parseCl2EventCode(r.event_code);
                    return {
                        swimmer_name: r.swimmer, distance, stroke, course: 'LCM',
                        time: r.time, meet_name: importContext.value?.meetName || teamLabel || pendingImportFileName.value.replace(/\.(hy3|cl2)$/i, ''),
                        _include: true
                    };
                });
                importPreview.value = { detected_type: 'times', records };
                importColumns.value = Object.keys(records[0]).filter(k => k !== '_include');
                importState.value = { status: 'preview', message: '' };
            } catch (err) {
                importState.value = { status: 'error', message: err.message };
            }
        }

        // ============================================================
        // EXPORTS -- roster, attendance, meet results as CSV; calendar
        // as ICS. All go through one shared download trigger.
        // ============================================================
        function downloadTextFile(filename, content, mime = 'text/csv') {
            const blob = new Blob([content], { type: mime + ';charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = filename;
            document.body.appendChild(a); a.click(); document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }
        function csvEscape(v) {
            const s = (v === null || v === undefined) ? '' : String(v);
            return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
        }
        function toCsv(rows, columns) {
            const header = columns.map(c => csvEscape(c.label)).join(',');
            const body = rows.map(r => columns.map(c => csvEscape(c.get(r))).join(',')).join('\n');
            return header + '\n' + body;
        }

        async function exportRosterCsv() {
            const group = rosterExportGroup.value;
            const rows = group ? swimmers.value.filter(s => s.group_name === group) : swimmers.value;
            const csv = toCsv(rows, [
                { label: 'First Name', get: r => r.first_name },
                { label: 'Last Name', get: r => r.last_name },
                { label: 'Birthdate', get: r => r.birthdate },
                { label: 'Gender', get: r => r.gender },
                { label: 'Group', get: r => r.group_name },
            ]);
            downloadTextFile(`${myTeam.value}-roster${group ? '-' + group : ''}.csv`, csv);
        }

        // Exports a per-swimmer PERCENTAGE summary (one row per athlete),
        // not the raw per-date records -- the on-screen marking UI (date
        // picker, present/excused/absent toggles, per-swimmer history
        // modal) is completely untouched; only what gets exported changed.
        // Respects whichever season is currently selected on-screen, same
        // as the percentages already shown there, rather than always
        // being all-time regardless of what's selected.
        function buildAttendancePercentRows(data, groupName) {
            const relevantSwimmers = groupName ? swimmers.value.filter(s => s.group_name === groupName) : swimmers.value.filter(s => s.group_name);
            return relevantSwimmers.map(s => {
                const sRows = (data || []).filter(r => r.swimmer_id === s.id);
                const present = sRows.filter(r => r.status === 'present' || r.status === 'excused').length;
                const total = sRows.length;
                return {
                    firstName: s.first_name, lastName: s.last_name, group: s.group_name,
                    percent: total > 0 ? Math.round((present / total) * 100) : null,
                    practicesTracked: total,
                };
            }).sort((a, b) => a.lastName.localeCompare(b.lastName));
        }

        async function exportAttendanceCsv(groupName) {
            const swimmerIds = (groupName ? swimmers.value.filter(s => s.group_name === groupName) : swimmers.value).map(s => s.id);
            if (!swimmerIds.length) return alert('No swimmers to export.');
            const selectedSeason = seasonsList.value.find(s => s.id === selectedSeasonId.value);
            let query = client.from('attendance').select('swimmer_id, status').eq('team_id', myTeam.value).in('swimmer_id', swimmerIds);
            if (selectedSeason) query = query.gte('practice_date', selectedSeason.start_date).lte('practice_date', selectedSeason.end_date);
            const { data, error } = await query;
            if (error) return alert('Error exporting attendance: ' + error.message);
            const rows = buildAttendancePercentRows(data, groupName);
            const csv = toCsv(rows, [
                { label: 'First Name', get: r => r.firstName },
                { label: 'Last Name', get: r => r.lastName },
                { label: 'Group', get: r => r.group },
                { label: 'Attendance %', get: r => r.percent === null ? 'No data' : r.percent },
                { label: 'Practices Tracked', get: r => r.practicesTracked },
            ]);
            downloadTextFile(`${myTeam.value}-${groupName || 'all'}-attendance.csv`, csv);
        }

        // Shared table-style PDF generator, used by both Attendance and
        // Calendar exports below. jsPDF + autoTable is the standard,
        // reliable combination for exactly this "data as a PDF table"
        // pattern -- more consistent across mobile browsers than relying
        // on the print dialog's own "Save as PDF" destination.
        function generateTablePdf(title, subtitle, columns, rows) {
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF();
            doc.setFontSize(16); doc.setFont(undefined, 'bold');
            doc.text(title, 14, 18);
            if (subtitle) { doc.setFontSize(10); doc.setFont(undefined, 'normal'); doc.setTextColor(120); doc.text(subtitle, 14, 25); }
            doc.autoTable({
                startY: subtitle ? 30 : 24,
                head: [columns.map(c => c.label)],
                body: rows.map(r => columns.map(c => String(c.get(r) ?? ''))),
                styles: { fontSize: 9, cellPadding: 3 },
                headStyles: { fillColor: [15, 23, 42] },
                alternateRowStyles: { fillColor: [248, 250, 252] },
            });
            return doc;
        }

        async function exportAttendancePdf(groupName) {
            const swimmerIds = (groupName ? swimmers.value.filter(s => s.group_name === groupName) : swimmers.value).map(s => s.id);
            if (!swimmerIds.length) return alert('No swimmers to export.');
            const selectedSeason = seasonsList.value.find(s => s.id === selectedSeasonId.value);
            let query = client.from('attendance').select('swimmer_id, status').eq('team_id', myTeam.value).in('swimmer_id', swimmerIds);
            if (selectedSeason) query = query.gte('practice_date', selectedSeason.start_date).lte('practice_date', selectedSeason.end_date);
            const { data, error } = await query;
            if (error) return alert('Error exporting attendance: ' + error.message);
            const rows = buildAttendancePercentRows(data, groupName);
            const doc = generateTablePdf(`${setupTeamName.value || myTeam.value} — ${groupName || 'All'} Attendance`, `${selectedSeason ? selectedSeason.name : 'All-Time'} — Exported ${new Date().toLocaleDateString()}`,
                [
                    { label: 'First Name', get: r => r.firstName },
                    { label: 'Last Name', get: r => r.lastName },
                    { label: 'Group', get: r => r.group },
                    { label: 'Attendance %', get: r => r.percent === null ? 'No data' : r.percent + '%' },
                    { label: 'Practices Tracked', get: r => r.practicesTracked },
                ], rows);
            doc.save(`${myTeam.value}-${groupName || 'all'}-attendance.pdf`);
        }

        async function exportMeetResultsCsv() {
            if (!selectedMeet.value) return alert('Open a meet first.');
            const { data, error } = await client.from('meet_entries')
                .select('*, swimmers(first_name, last_name), meet_events(event_number, gender, distance, stroke)')
                .eq('meet_id', selectedMeet.value.id);
            if (error) return alert('Error exporting meet results: ' + error.message);
            const csv = toCsv(data || [], [
                { label: 'Event #', get: r => r.meet_events?.event_number },
                { label: 'Gender', get: r => r.meet_events?.gender },
                { label: 'Distance', get: r => r.meet_events?.distance },
                { label: 'Stroke', get: r => r.meet_events?.stroke },
                { label: 'First Name', get: r => r.swimmers?.first_name },
                { label: 'Last Name', get: r => r.swimmers?.last_name },
                { label: 'Seed Time (sec)', get: r => r.seed_time_seconds },
                { label: 'Status', get: r => r.status },
            ]);
            downloadTextFile(`${selectedMeet.value.name || 'meet'}-results.csv`, csv);
        }

        // Bare event list -- no entries yet, since this runs during Create
        // Meet setup before any swimmer has been entered. Meant for a coach
        // to bring the event structure into their own meet-running software
        // (Hy-Tek Meet Manager, TeamUnify, etc.) -- CSV rather than a
        // reverse-engineered binary format, since every meet program can
        // import CSV reliably and this doesn't risk producing a file that
        // silently fails to load correctly.
        async function exportMeetEventsCsv() {
            if (!selectedMeet.value) return alert('Create the meet first.');
            const csv = toCsv(meetEventsList.value, [
                { label: 'Event #', get: r => r.event_number },
                { label: 'Gender', get: r => r.gender },
                { label: 'Distance', get: r => r.distance },
                { label: 'Stroke', get: r => r.stroke },
                { label: 'Qual Time (sec)', get: r => r.qual_time_seconds },
            ]);
            downloadTextFile(`${selectedMeet.value.name || 'meet'}-events.csv`, csv);
        }

        function icsEscape(s) { return String(s || '').replace(/[\\,;]/g, m => '\\' + m).replace(/\n/g, '\\n'); }
        // Events store a date plus optional "HH:MM" times, exported as local ("floating") time.
        function icsDateTime(date, time) { return date.replace(/-/g, '') + 'T' + time.replace(/:/g, '').padEnd(6, '0').slice(0, 6); }

        async function loadEventsForExport() {
            const { data, error } = await client.from('calendar_events').select('*').eq('team_id', myTeam.value).order('start_date', { ascending: true }).order('start_time', { ascending: true });
            if (error) { alert('Error exporting calendar: ' + error.message); return null; }
            return data || [];
        }

        async function exportCalendarIcs() {
            const data = await loadEventsForExport();
            if (!data) return;
            const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
            const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Swimatics//EN'];
            data.filter(e => e.start_date).forEach(e => {
                lines.push('BEGIN:VEVENT', `UID:${e.id}@swimatics`, `DTSTAMP:${stamp}`);
                if (e.start_time) {
                    lines.push(`DTSTART:${icsDateTime(e.start_date, e.start_time)}`);
                    if (e.end_time && e.end_time > e.start_time) lines.push(`DTEND:${icsDateTime(e.start_date, e.end_time)}`);
                } else {
                    lines.push(`DTSTART;VALUE=DATE:${e.start_date.replace(/-/g, '')}`);
                }
                lines.push(`SUMMARY:${icsEscape(e.title)}`, `LOCATION:${icsEscape(e.location)}`, `DESCRIPTION:${icsEscape(e.notes)}`, 'END:VEVENT');
            });
            lines.push('END:VCALENDAR');
            downloadTextFile(`${myTeam.value}-calendar.ics`, lines.join('\r\n'), 'text/calendar');
        }

        async function exportCalendarPdf() {
            const data = await loadEventsForExport();
            if (!data) return;
            const doc = generateTablePdf(`${setupTeamName.value || myTeam.value} — Calendar`, `Exported ${new Date().toLocaleDateString()}`,
                [
                    { label: 'Date', get: r => r.start_date ? new Date(r.start_date + 'T00:00:00').toLocaleDateString() : '' },
                    { label: 'Time', get: r => r.start_time ? formatTime12h(r.start_time) : '' },
                    { label: 'Event', get: r => r.title },
                    { label: 'Location', get: r => r.location },
                ], data);
            doc.save(`${myTeam.value}-calendar.pdf`);
        }

        // ============================================================
        // HY3 meet entries export -- the file structure (record types,
        // field layout, fixed-width formatting) is well-documented and
        // reliable. The checksum on each line is NOT officially
        // published by Hy-Tek -- this is a best-effort implementation
        // of the community's reverse-engineered approach, and even the
        // people who originally documented it reported difficulty
        // reproducing it exactly. TEST an exported file against real
        // Hy-Tek software (or have a meet host test-import it) before
        // relying on this for an actual meet submission.
        // ============================================================
        function padR(s, len) { s = String(s ?? ''); return s.length >= len ? s.slice(0, len) : s + ' '.repeat(len - s.length); }
        function padL(s, len, padChar = ' ') { s = String(s ?? ''); return s.length >= len ? s.slice(0, len) : padChar.repeat(len - s.length) + s; }

        function hy3Checksum(line129) {
            // Best-effort reconstruction of the community-documented
            // approach: sum odd-position characters, sum even-position
            // characters doubled, combine, take last 2 digits. UNVERIFIED
            // against real Hy-Tek software -- see the note above.
            let oddSum = 0, evenSum = 0;
            for (let i = 0; i < line129.length; i++) {
                const code = line129.charCodeAt(i);
                if (i % 2 === 0) oddSum += code; else evenSum += code * 2;
            }
            const total = oddSum + evenSum;
            return padL(String(total % 100), 2, '0');
        }

        function formatHy3Time(seconds) {
            if (seconds == null) return padR('', 8);
            const m = Math.floor(seconds / 60);
            const s = (seconds % 60).toFixed(2).padStart(5, '0');
            return padR(`${m}:${s}`, 8);
        }

        async function exportMeetEntriesHy3() {
            if (!selectedMeet.value) return alert('Open a meet first.');
            const { data: entries, error } = await client.from('meet_entries')
                .select('*, swimmers(first_name, last_name, birthdate, gender), meet_events(event_number, gender, distance, stroke)')
                .eq('meet_id', selectedMeet.value.id).eq('status', 'approved');
            if (error) return alert('Error building HY3: ' + error.message);
            if (!entries?.length) return alert('No approved entries for this meet yet.');

            const lines = [];
            lines.push(`A0V3  20${myTeam.value}${' '.repeat(20)}Swimatics${' '.repeat(20)}`);
            entries.forEach(en => {
                const swimmerName = padR(`${en.swimmers?.last_name}, ${en.swimmers?.first_name}`, 20);
                const stroke = (en.meet_events?.stroke || '?')[0];
                const body =
                    'E1' +
                    padR(en.meet_events?.gender === 'Boys' ? 'M' : 'F', 1) +
                    padR(myTeam.value, 6) +
                    swimmerName +
                    padL(en.meet_events?.distance, 4) +
                    padR(stroke, 1) +
                    padL(en.meet_events?.event_number, 3) +
                    formatHy3Time(en.seed_time_seconds) +
                    'NN N';
                const checksum = hy3Checksum(body.slice(0, 129).padEnd(129, ' '));
                lines.push(body + ' ' + checksum);
            });

            downloadTextFile(`${selectedMeet.value.name || 'meet'}-entries.hy3`, lines.join('\r\n'), 'text/plain');
            alert("HY3 file downloaded. IMPORTANT: this checksum is unverified against real Hy-Tek software (see the note in this feature) -- test it or confirm with your meet host before relying on it for a real submission.");
        }

        async function confirmImport() {
            const rows = importPreview.value.records.filter(r => r._include);
            const type = importPreview.value.detected_type;
            let inserted = 0, skipped = 0, createdMeetName = null;

            // times/attendance need a swimmer match by name against
            // swimmers.value below -- but confirmTeamSelection only
            // refreshes that when "my own roster" was picked during
            // extraction. If a specific team was chosen instead, this
            // could still be running the final match against stale data
            // from a previously-viewed team, not just empty data -- so
            // this always reloads rather than only checking for empty.
            if (type === 'times' || type === 'attendance') {
                await loadSwimmers();
            }

            try {
                if(type === 'roster') {
                    const normalizeGender = g => {
                        const v = (g || '').toLowerCase().trim();
                        if (['m', 'male', 'boy'].includes(v)) return 'male';
                        if (['f', 'female', 'girl'].includes(v)) return 'female';
                        return null;
                    };
                    const payloads = rows.map(r => ({
                        team_id: myTeam.value,
                        first_name: r.first_name || r.name?.split(' ')[0] || 'Unknown',
                        last_name: r.last_name || r.name?.split(' ').slice(1).join(' ') || '',
                        birthdate: r.birthdate || null,
                        group_name: r.group_name || r.group || null,
                        gender: normalizeGender(r.gender || r.sex)
                    }));
                    const { error } = await client.from("swimmers").insert(payloads);
                    if(error) throw error;
                    inserted = payloads.length;

                } else if(type === 'times' || type === 'attendance' || type === 'meet_events') {
                    if(type === 'meet_events') {
                        let targetMeetId = selectedMeet.value?.id;

                        if (!targetMeetId) {
                            if (!importDetectedMeetInfo.value) {
                                throw new Error("Open a meet first (Meets > select a meet) before importing its event list.");
                            }
                            // Auto-create the meet from info parsed directly out
                            // of the file -- but reuse an existing meet with the
                            // same name first, so re-importing the same file
                            // doesn't create duplicates.
                            const info = importDetectedMeetInfo.value;
                            const { data: existing } = await client.from('meets').select('id').eq('team_id', myTeam.value).eq('name', info.name).maybeSingle();
                            if (existing) {
                                targetMeetId = existing.id;
                            } else {
                                const { data: created, error: meetErr } = await client.from('meets').insert({
                                    team_id: myTeam.value, name: info.name, location: info.location, start_date: info.start_date
                                }).select('id').single();
                                if (meetErr) throw meetErr;
                                targetMeetId = created.id;
                                createdMeetName = info.name;
                            }
                        }

                        const payloads = rows.map(r => ({
                            meet_id: targetMeetId,
                            event_number: r.event_number || null,
                            gender: r.gender || 'X',
                            distance: parseInt(r.distance) || 0,
                            stroke: r.stroke || 'Free',
                            qual_time_seconds: parseTimeToSeconds(r.qual_time || r.qualifying_time || r.time)
                        }));
                        const { error } = await client.from("meet_events").insert(payloads);
                        if(error) throw error;
                        inserted = payloads.length;
                        if (!selectedMeet.value) {
                            const { data: fresh } = await client.from('meets').select('*').eq('id', targetMeetId).single();
                            if (fresh) { selectedMeet.value = fresh; currentView.value = 'meet-detail'; }
                        }
                        loadMeetEvents(targetMeetId);
                    } else {
                        // times / attendance need a swimmer match by name.
                        // Tries "First Last" first, then "Last, First" --
                        // real Hy-Tek results exports conventionally use the
                        // latter, so relying on only one format silently
                        // skipped every row from a real results file. Falls
                        // back to matching on just the first word of the
                        // first name if neither exact form matches -- a
                        // middle initial or extra token in the export
                        // shouldn't be enough to drop a real roster match.
                        const norm = s => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
                        for(const r of rows) {
                            const raw = norm(r.swimmer_name || r.name || '');
                            let match = swimmers.value.find(s => norm(`${s.first_name} ${s.last_name}`) === raw);
                            if (!match && raw.includes(',')) {
                                const [lastPart, firstPart] = raw.split(',').map(p => p.trim());
                                match = swimmers.value.find(s => norm(`${firstPart} ${lastPart}`) === norm(`${s.first_name} ${s.last_name}`));
                                if (!match) {
                                    const firstWord = firstPart.split(' ')[0];
                                    match = swimmers.value.find(s => norm(s.last_name) === norm(lastPart) && norm(s.first_name.split(' ')[0]) === norm(firstWord));
                                }
                            }
                            if(!match) { skipped++; continue; }
                            if(type === 'times') {
                                const isMeetResults = importContext.value?.type === 'meet_results';
                                const payload = {
                                    team_id: myTeam.value, swimmer_id: match.id,
                                    distance: parseInt(r.distance) || 0, stroke: r.stroke || 'Free',
                                    course: r.course || 'SCY', time_seconds: parseTimeToSeconds(r.time),
                                    swim_date: r.date || r.swim_date || null, meet_name: r.meet_name || null,
                                    source: 'import'
                                };
                                if (isMeetResults && importContext.value.meetId) {
                                    payload.meet_id = importContext.value.meetId;
                                    payload.meet_name = importContext.value.meetName || payload.meet_name;
                                    payload.swim_date = importContext.value.meetDate || payload.swim_date;
                                    payload.source = 'coach_verified';
                                    // Match the precise event this result belongs
                                    // to, if that meet's events have been set up --
                                    // this is what makes the result show up
                                    // correctly on the meet's own Results tab.
                                    const matchingEvent = (importContext.value.meetEvents || []).find(e =>
                                        e.distance === payload.distance && e.stroke === payload.stroke);
                                    if (matchingEvent) payload.meet_event_id = matchingEvent.id;
                                }
                                const { error } = await client.from("swim_times").insert(payload);
                                if(!error) inserted++; else skipped++;
                            } else {
                                const { error } = await client.from("attendance").upsert({
                                    team_id: myTeam.value, swimmer_id: match.id,
                                    practice_date: r.date, status: (r.status || 'present').toLowerCase()
                                }, { onConflict: 'swimmer_id,practice_date' });
                                if(!error) inserted++; else skipped++;
                            }
                        }
                    }
                } else {
                    throw new Error("Unrecognized data type — nothing was imported.");
                }

                importState.value = { status: 'done', message: `${createdMeetName ? `Created "${createdMeetName}" and imported` : 'Imported'} ${inserted} row(s)${skipped ? `, skipped ${skipped} (no matching swimmer found)` : ''}.` };
                if(type === 'roster') loadSwimmers();
                if(type === 'times' && importContext.value?.type === 'meet_results' && importContext.value.meetId) loadMeetResults(importContext.value.meetId);

            } catch(err) {
                importState.value = { status: 'error', message: err.message };
            }
        }

        function formatPracticeDate(d) {
            if(!d) return "ARCHIVED";
            const options = { weekday: 'short', month: 'short', day: 'numeric' };
            return new Date(d + 'T00:00:00').toLocaleDateString('en-US', options);
        }

        function checkUrlForInvite() {
            const urlParams = new URLSearchParams(window.location.search);
            if(urlParams.get('invite') && urlParams.get('key')) {
                localStorage.setItem('pending_invite_code', urlParams.get('invite'));
                localStorage.setItem('pending_invite_key', urlParams.get('key'));
                localStorage.setItem('pending_invite_role', urlParams.get('role') || 'coach');
                if (urlParams.get('swimmer')) {
                    localStorage.setItem('pending_invite_swimmer', urlParams.get('swimmer'));
                } else {
                    localStorage.removeItem('pending_invite_swimmer');
                }
                hasPendingInvite.value = true;
                window.history.replaceState({}, document.title, window.location.pathname);
            } else if (localStorage.getItem('pending_invite_code')) {
                hasPendingInvite.value = true;
            }
        }

        // Direct, JS-based enforcement of the sidebar/content layout,
        // independent of any CSS cascade or specificity question entirely.
        // Inline styles set here have higher specificity than any class-
        // based rule (Tailwind's or the hand-written .app-sidebar/
        // .main-content-area rules), so this holds even if some other,
        // still-unidentified rule is interfering with those. Runs on
        // mount, on window resize (this *is* "detect screen size and
        // have it automatically do it"), and after every view change,
        // since main-content-area gets recreated on each navigation via
        // its :key="currentView" binding.
        function enforceLayoutPositioning() {
            const isDesktop = window.innerWidth >= 768;
            const sidebar = document.querySelector('.app-sidebar');
            const mainContent = document.querySelector('.main-content-area');
            const topBar = document.querySelector('.glass-nav');
            const categoryBar = document.querySelector('.category-bar-offset');

            if (sidebar) {
                sidebar.style.display = isDesktop ? 'flex' : 'none';
                sidebar.style.flexDirection = isDesktop ? 'column' : '';
                sidebar.style.position = isDesktop ? 'fixed' : '';
                sidebar.style.top = isDesktop ? '0' : '';
                sidebar.style.bottom = isDesktop ? '0' : '';
                sidebar.style.left = isDesktop ? '0' : '';
                sidebar.style.zIndex = isDesktop ? '40' : '';
                sidebar.style.width = isDesktop ? '256px' : '';
                sidebar.style.flexShrink = isDesktop ? '0' : '';
            }
            if (mainContent) {
                mainContent.style.marginLeft = isDesktop ? '256px' : '';
                mainContent.style.width = isDesktop ? 'calc(100vw - 256px)' : '';
                mainContent.style.maxWidth = isDesktop ? '1200px' : '';
                mainContent.style.boxSizing = isDesktop ? 'border-box' : '';
                mainContent.style.marginTop = isDesktop ? '132px' : '24px';
                mainContent.style.padding = isDesktop ? '24px' : '16px';
            }
            if (topBar) {
                topBar.style.marginLeft = isDesktop ? '256px' : '';
            }
            if (categoryBar) {
                categoryBar.style.display = isDesktop ? 'flex' : 'none';
                categoryBar.style.left = isDesktop ? '256px' : '';
            }
        }

        onMounted(async ()=>{
            checkUrlForInvite();
            checkDraft();
            resetAnalyticsDates();
            registerSwimaticsServiceWorker();
            nextTick(enforceLayoutPositioning);
            window.addEventListener('resize', enforceLayoutPositioning);
            
            const { data } = await client.auth.getUser();
            user.value = data?.user;

            // FIX: right after a Google OAuth redirect, Supabase's own
            // internal token processing is asynchronous and can still be
            // in flight when this code runs -- getUser() can return no
            // user even though the person just signed in successfully.
            // If the URL still carries OAuth redirect markers and we came
            // up empty, retry a few times with escalating waits before
            // concluding nobody's signed in. A single fixed wait was
            // timing-fragile -- when token processing ran slower than that
            // one wait (slower network, cold start, busy device), the app
            // gave up and showed the sign-in screen again even though
            // Google had authenticated successfully, which reads as an
            // endless sign-in loop and can appear on one device or load
            // but not another purely based on timing.
            if (!user.value && (window.location.hash.includes('access_token') || window.location.search.includes('code='))) {
                for (const waitMs of [400, 700, 1000, 1500]) {
                    await new Promise(r => setTimeout(r, waitMs));
                    const retry = await client.auth.getUser();
                    if (retry.data?.user) { user.value = retry.data.user; break; }
                }
                // Clean the OAuth markers out of the URL regardless, so a
                // manual refresh can never re-trigger this processing path
                // against a stale, already-consumed token.
                if (window.history.replaceState) {
                    window.history.replaceState({}, document.title, window.location.pathname);
                }
            }

            loadThemePreference();
            
            if (user.value) {
                // Check push status on load (chains into the enable-
                // notifications banner decision) so a normal login can
                // surface the prompt -- previously this only ran when the
                // user happened to open Settings, so most people were
                // never asked at all.
                if (myTeam.value) checkExistingPushSubscription();
                if (!myTeam.value) {
                    if (localStorage.getItem('pending_invite_code')) {
                        isProcessingInvite.value = true;
                        currentView.value = 'onboarding';
                        const inviteCode = localStorage.getItem('pending_invite_code');
                        // FIX: the invite link carries the already-hashed password (see
                        // copyInviteLink) — pass it straight to joinTeam instead of putting
                        // it in teamPassword.value, which would get hashed a second time
                        // and never match.
                        let inviteHash = null;
                        try { inviteHash = atob(localStorage.getItem('pending_invite_key') || ''); } catch (e) { inviteHash = null; }
                        if (!inviteHash) {
                            // Half-saved or corrupted invite: drop it instead of crashing startup
                            ['pending_invite_code','pending_invite_key','pending_invite_role','pending_invite_swimmer'].forEach(k => localStorage.removeItem(k));
                            isProcessingInvite.value = false;
                            hasPendingInvite.value = false;
                            await checkMyPendingCoachRequest();
                        } else {
                        const inviteRole = localStorage.getItem('pending_invite_role') || 'coach';
                        const inviteSwimmerId = localStorage.getItem('pending_invite_swimmer');

                        if (inviteRole === 'athlete' && inviteSwimmerId) {
                            setTimeout(() => joinAsAthleteViaLink(inviteCode, inviteHash, inviteSwimmerId), 1000);
                        } else if (inviteRole === 'coach') {
                            setTimeout(() => requestCoachAccessViaLink(inviteCode, inviteHash), 1000);
                        } else {
                            joinCode.value = inviteCode;
                            setTimeout(() => joinTeam(inviteHash, inviteRole), 1000);
                        }
                        }
                    } else {
                        // No invite pending in localStorage -- but check for an
                        // outstanding coach request from a previous visit first,
                        // so simply reopening the app while waiting on approval
                        // doesn't show the setup form again unnecessarily.
                        // Otherwise: show the pre-payment setup form. No vault
                        // gets created here anymore -- that now only happens
                        // once the webhook receives a completed checkout.
                        currentView.value = 'onboarding';
                        await checkMyPendingCoachRequest();
                    }
                } else {
                    await checkForPendingCheckout();
                    await loadTeamSettings();

                    // setup_completed is now always true by the time a team
                    // exists at all -- setup happens BEFORE payment, and the
                    // webhook sets it true at creation. This check stays only
                    // as a defensive fallback, not the normal path anymore.
                    if (myRole.value === 'owner' && myTeamPlan.value && !myTeamSetupCompleted.value) {
                        currentView.value = 'team-setup';
                    } else {
                        loadGroups();
                        loadTeamLayout();
                        if (isParent.value) {
                            currentView.value = 'parent-home';
                            loadMyLinkedSwimmers();
                            loadMeets();
                            loadCalendarEvents();
                        } else if (isOffice.value) {
                            currentView.value = 'groups';
                            selectedGroupForEdit.value = null;
                            loadSwimmers();
                            loadAttendanceSummary();
                            refreshMyRole();
                        } else {
                            currentView.value = 'dashboard';
                            loadWorkouts();
                            loadSeasonPlans();
                            loadMyAssignedGroups();
                            refreshMyRole();
                        }
                    }
                }
            }

            // FIX: supabase-js v2 fires an 'INITIAL_SESSION' event immediately on
            // subscribe (in addition to the getUser() call above), which was
            // causing loadTeamSettings/loadWorkouts/loadSeasonPlans/loadGroups to
            // run twice on every page load. Only skip it when user.value is
            // ALREADY set (meaning getUser() above already caught it -- this
            // event really is redundant). If user.value is still empty when
            // this fires, it's the only remaining signal that a session
            // exists -- skipping it unconditionally is what caused the
            // sign-in loop (Google succeeds, but the app never picks up the
            // session and shows sign-in again).
            client.auth.onAuthStateChange((event, session) => {
                if (event === 'INITIAL_SESSION' && user.value) return;
                // Signed out (this tab, another tab, or a refresh token that died):
                // drop back to the sign-in screen instead of leaving a dead UI that
                // fails every query silently.
                if (event === 'SIGNED_OUT') {
                    if (user.value) { user.value = null; myRoleLive.value = null; }
                    return;
                }
                if (session) {
                    // Token refreshes (and anything else that leaves the person and
                    // their metadata unchanged) must not replace the user object --
                    // that re-triggers every computed value and re-render.
                    const prev = user.value;
                    const changed = !prev || prev.id !== session.user.id ||
                        JSON.stringify(prev.user_metadata) !== JSON.stringify(session.user.user_metadata);
                    if (changed) user.value = session.user;
                    if (event === 'TOKEN_REFRESHED') return;
                    if(!myTeam.value && currentView.value !== 'onboarding') currentView.value = 'onboarding';
                    else if (myTeam.value && currentView.value === 'onboarding') { 
                        loadTeamSettings(); loadGroups(); loadTeamLayout();
                        if (isParent.value || isAthlete.value) { currentView.value = 'parent-home'; loadMyLinkedSwimmers(); loadMeets(); loadCalendarEvents(); }
                        else if (isOffice.value) { currentView.value = 'groups'; selectedGroupForEdit.value = null; loadSwimmers(); loadAttendanceSummary(); }
                        else { currentView.value = 'dashboard'; loadWorkouts(); loadSeasonPlans(); loadMyAssignedGroups(); loadMeets(); loadSwimmers().then(() => { loadTodayAttendanceSummary(); loadAttendanceSummary(); }); }
                    }
                }
            });

            // FIX: mobile browsers silently kill the Realtime websocket
            // connection (and can let the auth session go stale) when a
            // phone is locked or the app is backgrounded for a while --
            // a documented Supabase behavior, not something specific to
            // this app. Without handling it, the page just sits on
            // whatever it last showed until manually refreshed. Detecting
            // a MEANINGFUL period backgrounded and reloading is simpler
            // and more reliable than hand-rolling reconnection logic for
            // every realtime channel and load function individually --
            // it's exactly what manually refreshing already does, just
            // automatic.
            let hiddenAt = null;
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') {
                    hiddenAt = Date.now();
                } else if (document.visibilityState === 'visible' && hiddenAt) {
                    const awayMs = Date.now() - hiddenAt;
                    hiddenAt = null;
                    if (awayMs > 2 * 60 * 1000 && user.value) {
                        location.reload();
                    }
                }
            });

            // Role / access sync. Mints a fresh session token (every RLS policy
            // reads the role and group assignments baked into the token, so a
            // promoted or newly group-assigned coach needs one) and checks the
            // person still belongs to the team. Runs every 20s instead of 10s,
            // skips while the tab is hidden, and never overlaps itself: a slow
            // network used to stack refreshSession calls on top of each other,
            // which with refresh-token rotation can invalidate the session and
            // look like a random sign-out. refreshSession already returns the
            // fresh user, so the separate getUser() round trip is gone.
            let accessSyncBusy = false;
            setInterval(async () => {
                if (accessSyncBusy || document.visibilityState !== 'visible') return;
                if (!(user.value && myTeam.value)) return;
                accessSyncBusy = true;
                try {
                    const { data: refreshed } = await client.auth.refreshSession();
                    const freshUser = refreshed?.user;
                    if (freshUser && !freshUser.user_metadata?.team_id) {
                        alert("Your access to this vault has been revoked.");
                        logout();
                        return;
                    }
                    await refreshMyRole();
                    // Keep the "which groups can I act on" cache fresh too, so a
                    // newly-assigned group shows up in the Analytics/Season
                    // Plan/Calendar dropdowns without a reload.
                    if (!isParent.value && !isOffice.value) loadMyAssignedGroups();
                } catch (e) {
                    console.warn('Access sync skipped:', e);
                } finally {
                    accessSyncBusy = false;
                }
            }, 20000);
        });

        // TIME FORMATTING ENGINE
        function timeToSec(t) { 
            if (!t || typeof t !== 'string') return 0; 
            let [m, s] = t.split(":").map(Number); 
            return (m * 60) + (s || 0); 
        }

        // Displays a swim duration as "M:SS.hh" (or just "SS.hh" for
        // sub-minute times, the conventional way swim times are shown) --
        // distinct from formatTime below, which is a time-of-day formatter
        // ("5:30pm") and would be wrong here despite the similar name.
        function formatSwimTime(seconds) {
            if (seconds == null) return '—';
            const m = Math.floor(seconds / 60);
            const s = seconds % 60;
            if (m > 0) return `${m}:${s.toFixed(2).padStart(5, '0')}`;
            return s.toFixed(2);
        }

        function secToTime(s){ 
            let m=Math.floor(s/60); 
            let sec=s%60; 
            return `${m}:${sec.toString().padStart(2,"0")}`; 
        }

        function timeOfDayToSec(t) { 
            if(!t) return 0; 
            let [h,m]=t.split(":").map(Number); 
            return (h * 3600) + ((m || 0) * 60); 
        }

        function formatTime(sec){ 
            let totalHours = Math.floor(sec/3600);
            let h = totalHours % 12 || 12; 
            let m = Math.floor((sec%3600)/60); 
            let ap = (totalHours % 24) >= 12 ? 'pm' : 'am'; 
            return `${h}:${m.toString().padStart(2,"0")}${ap}`;
        }

        const formattedStartTime = computed(() => {
            if (!start.value) return "";
            return formatTime(timeOfDayToSec(start.value));
        });

        function parseLine(str, baseSec){
            // A line that opens with a clock time ("10:00" or "2:00 break") is rest, not yardage.
            const restMatch = str.trim().match(/^(\d+:\d{2})(?!\d)/);
            if(restMatch) return {rest:true,dur:timeToSec(restMatch[1]),label:str.trim(),q:1,d:0};
            
            let m=str.match(/(\d+)\s*[xX]\s*(\d+)/i); let q=1,d=0;
            // "200 free (4x50 feel)" is a 200: a leading distance wins over an NxD inside the note.
            const lead = str.match(/^(\d+)(?!\d|\s*[xX]\s*\d)/);
            if(lead){d=+lead[1];} else if(m){q=+m[1]; d=+m[2];} else return null;
            // FIX: was `/[@|on]\s*(\d+):(\d+)/` — a character class, which only ever
            // matched a single stray '@' | '|' | 'o' | 'n' character rather than the
            // intended literal words "@" or "on". Use a proper alternation instead.
            // "@ :40" (no minutes) is valid after "@"; "on" still needs minutes so notes like "kick on :25" stay notes.
            // "@" wins; "on 1:30" is the interval only when there is no "@". Only that one
            // is removed from the note, so "(IM on 3:00)" keeps its wording.
            let paceMatch = str.match(/@\s*(\d*):(\d+)/) || str.match(/on\s*(\d+):(\d+)/i);
            let dur = paceMatch ? (parseInt(paceMatch[1] || 0)*60 + parseInt(paceMatch[2])) : Math.round((d/100)*baseSec);
            let rest = lead ? str.slice(lead[0].length) : str.replace(m[0],"");
            let label = (paceMatch ? rest.replace(paceMatch[0],"") : rest).trim();
            return { rest:false, q, d, dur, label, p:secToTime(dur) };
        }

        // Lays out a tree section: two sets per bough, the last set on the trunk.
        // Bough edges are placed in the gaps between sets so lines never cross text.
        // Units are printed pixels (the sheet is 720 wide), so f is the coach's font size:
        // tree text is exactly as big as every other set line.
        function treeLayout(sec, f) {
            const rows = sec.blocks.flatMap(b => b.sets.map(s => ({
                text: s.rest ? `REST ${s.label}` : `${b.rep > 1 ? b.rep + ' rounds: ' : ''}${s.q}x${s.d} @ ${s.p}`,
                note: s.rest ? '' : s.label
            })));
            const wrap = (note, max) => (note || '').split(' ').filter(Boolean).reduce((lines, word) => {
                const last = lines.length - 1;
                if (last >= 0 && (lines[last] + ' ' + word).length <= max) lines[last] += ' ' + word;
                else lines.push(word);
                return lines;
            }, []);
            const trunkRow = rows.length > 2 ? rows.pop() : null;
            const boughCount = Math.max(1, Math.ceil(rows.length / 2));
            // bough half-widths grow with the font, leaving the sides free for notes
            const narrow = Math.min(200, Math.max(105, f * 7)), wide = Math.min(230, Math.max(170, f * 10));
            const room = 360 - wide - 6;
            const place = (row, i, y) => ({
                ...row, y,
                lines: wrap(row.note, Math.max(8, Math.floor(room / (f * 0.5)))),
                noteX: i % 2 ? 360 + wide + 6 : 360 - wide - 6,
                textHalf: row.text.length * f * 0.29 + 6
            });
            const rowHeight = row => Math.max(2.4 * f, row.lines.length * f * 0.95 + 0.6 * f);
            const out = [], edges = [], ornaments = [];
            const apex = 2.4 * f;
            let y = apex, k = 0;
            for (let i = 0; i < rows.length; i += 2, k++) {
                const half = boughCount === 1 ? wide : Math.round(narrow + (wide - narrow) * k / (boughCount - 1));
                const top = k === 0 ? apex : y - 1.6 * f;
                if (k === 0) y += Math.max(3.2 * f, 60);
                rows.slice(i, i + 2).forEach((row, n) => {
                    const placed = place(row, i + n, 0);
                    const h = rowHeight(placed);
                    placed.y = y + h / 2 + f * 0.35;
                    out.push(placed);
                    y += h;
                });
                const topHalf = k === 0 ? 0 : Math.round(edges[k - 1].half * 0.66);
                edges.push({ top, bottom: y + 0.4 * f, half, topHalf });
                ornaments.push([360 - half + 2 * f, y - 0.6 * f], [360 + half - 2 * f, y - 0.6 * f]);
                y += 1.4 * f;
            }
            const bough = ({ top, bottom, half, topHalf }) => {
                const teeth = Math.round(half / 18) * 2;
                const side = d => `${360 + d * (topHalf + (half - topHalf) * 0.66)} ${top + (bottom - top) * 0.66}`;
                let d = `M ${360 + topHalf} ${top} Q ${side(1)} ${360 + half} ${bottom}`;
                for (let t = 1; t <= teeth; t++) {
                    const x = 360 + half - (2 * half * t) / teeth;
                    d += ` L ${x} ${t % 2 ? bottom - 0.6 * f : bottom + (t === teeth ? 0 : 0.2 * f)}`;
                }
                return d + ` Q ${side(-1)} ${360 - topHalf} ${top} Z`;
            };
            const boughs = edges.map(bough).reverse();
            let trunk = null, height = y;
            if (trunkRow) {
                const top = y - 1.6 * f;
                const placed = place(trunkRow, out.length, 0);
                const h = rowHeight(placed);
                placed.y = y + h / 2 - f * 0.1;
                out.push(placed);
                height = y + h + 4;
                const w = Math.max(80, placed.textHalf + 8);
                trunk = `M ${360 - w} ${top} L ${360 - w - 4} ${height - 2} L ${360 + w + 4} ${height - 2} L ${360 + w} ${top} Z`;
            }
            const star = `translate(360 ${apex}) scale(${Math.min(1.2, f / 16)})`;
            return { rows: out, boughs, trunk, ornaments, height: Math.round(height), star, f };
        }

        function getCategories(txt) {
            if(!txt) return { type: null, stroke: null };
            let t = txt.toLowerCase();
            
            let type = null;
            if(t.includes('kick')) type = 'kick';
            else if(t.includes('pull')) type = 'pull';
            else if(t.includes('drill')) type = 'drill';
            else if(t.includes('swim')) type = 'swim';

            let stroke = null;
            if(t.includes('fly') || t.includes('butterfly')) stroke = 'fly';
            else if(t.includes('back')) stroke = 'back';
            else if(t.includes('breast')) stroke = 'breast';
            else if(t.match(/\bim\b/) || t.includes('medley') || t.includes('i.m.')) stroke = 'im';
            else if(t.includes('free')) stroke = 'free';
            else if(t.includes('stroke') || t.includes('choice')) stroke = 'stroke';

            return { type, stroke };
        }

        function parseContentBlock(text, baseStr, startTimeStr) {
            if(!text) return [];
            let baseSeconds = timeToSec(baseStr || "1:30");
            let t = timeOfDayToSec(startTimeStr || "00:00"); 
            
            let out=[]; let secBlock={title:"WARMUP",blocks:[],y:0};
            let lines=text.split("\n").map(x=>x.trim()).filter(Boolean);
            
            for(let i=0;i<lines.length;i++){
                let l=lines[i];
                if(l.endsWith(":")){
                    if(secBlock.blocks.length) out.push(secBlock);
                    secBlock={title:l.replace(/:$/,""),blocks:[],y:0}; continue;
                }
                let roundMatch = l.match(/^(\d+)\s*x$/i);
                if(roundMatch){
                    let rep = parseInt(roundMatch[1]); let block = {rep, sets:[]}; i++;
                    while(i<lines.length && !lines[i].endsWith(":") && !/^(\d+)\s*x$/i.test(lines[i])){
                        let s = parseLine(lines[i], baseSeconds);
                        if(s) block.sets.push(s);
                        i++;
                    } i--;
                    block.y = block.sets.reduce((sum, s) => sum + (s.rest ? 0 : s.q * s.d), 0); // one round
                    // Swimmers go through every line, then repeat -- run the clock in that order.
                    // Each line keeps the time it starts first and the time its last round finishes.
                    for(let r=0; r<rep; r++){
                        block.sets.forEach(s => {
                            if(r===0) s.start = t;
                            if(!s.rest){ secBlock.y += s.q * s.d; t += s.dur * s.q; }
                            else { t += s.dur; }
                            s.end = t;
                        });
                    }
                    if(block.sets.length) secBlock.blocks.push(block);
                    continue;
                }
                let s = parseLine(l, baseSeconds);
                if(s){
                    s.start = t;
                    if(!s.rest){ secBlock.y += s.q * s.d; t += s.dur * s.q; }
                    else { t += s.dur; }
                    s.end = t;
                    secBlock.blocks.push({rep:1, sets:[s]});
                }
            } if(secBlock.blocks.length) out.push(secBlock); return out;
        }

        const parsed = computed(() => parseContentBlock(input.value, base.value, start.value));

        const totalYards = computed(()=>parsed.value.reduce((a,s)=>a+s.y,0));

        const duration = computed(()=> {
            let total = 0; 
            parsed.value.forEach(sec => {
                sec.blocks.forEach(b => {
                    let blockTime = 0;
                    b.sets.forEach(s => { blockTime += (s.dur * (s.q || 1)); });
                    total += (blockTime * (b.rep || 1));
                });
            });
            return Math.round(total/60);
        });

        const currentSetPace = computed(() => {
            let line = currentLineText.value.trim();
            if (!line) return "0:00";
            let baseSeconds = timeToSec(base.value || "1:30");
            let s = parseLine(line, baseSeconds);
            if (s && !s.rest && s.d > 0 && s.dur > 0) {
                let paceSecs = Math.round((s.dur / s.d) * 100);
                return secToTime(paceSecs);
            }
            return "0:00";
        });

        const stressScore = computed(() => {
            let total = 0;
            let baseSecs = timeToSec(base.value || "1:30");

            parsed.value.forEach(sec => {
                sec.blocks.forEach(b => {
                    b.sets.forEach(s => {
                        if (!s.rest && s.d > 0 && s.dur > 0) {
                            let paceSecs = (s.dur / s.d) * 100;
                            let intensity = baseSecs / paceSecs;
                            
                            intensity = Math.min(Math.max(intensity, 0.5), 1.6);
                            let distanceMultiplier = (s.q * s.d * (b.rep || 1)) / 100;
                            let setStress = distanceMultiplier * Math.pow(intensity, 2.8);
                            total += setStress;
                        }
                    });
                });
            });
            return Math.min(100, Math.round(total));
        });

        const stressColor = computed(() => {
            let s = stressScore.value;
            if(s < 40) return 'text-emerald-400';
            if(s < 75) return 'text-amber-400';
            return 'text-red-500';
        });

        // REAL-TIME EDITOR ENERGY SYSTEM TRACKER (ALIASES INCLUDED)
        const editorSystemTotals = computed(() => {
            let totals = {};
            if(!group.value) return totals;
            
            const g = teamGroupsList.value.find(x => x.name === group.value);
            if(g && g.energy_systems) {
                g.energy_systems.forEach(sys => totals[sys] = 0);
            }

            parsed.value.forEach(sec => {
                sec.blocks.forEach(b => {
                    b.sets.forEach(s => {
                        if (!s.rest && s.d > 0) {
                            let sys = getEnergySystem(s.label || sec.title, group.value);
                            if (sys && totals[sys] !== undefined) {
                                totals[sys] += s.q * s.d * (b.rep || 1);
                            }
                        }
                    });
                });
            });
            return totals;
        });

        const analyticsStats = computed(() => {
            let stats = {
                workouts: 0,
                totalYards: 0,
                type: { swim: 0, pull: 0, kick: 0, drill: 0 },
                stroke: { free: 0, back: 0, breast: 0, fly: 0, im: 0, stroke: 0 },
                systems: {}
            };

            cloudWorkouts.value.forEach(w => {
                let pass = true;
                if (analyticsGroup.value && w.group !== analyticsGroup.value) pass = false;
                if (analyticsStartDate.value && w.practice_date < analyticsStartDate.value) pass = false;
                if (analyticsEndDate.value && w.practice_date > analyticsEndDate.value) pass = false;
                
                if (pass) {
                    stats.workouts++;
                    let p = parseContentBlock(w.content, "1:30", "00:00");
                    let wDefaultStroke = (w.default_stroke || 'free').toLowerCase();
                    
                    p.forEach(sec => {
                        let blockCats = getCategories(sec.title);
                        
                        sec.blocks.forEach(b => {
                            b.sets.forEach(s => {
                                if (!s.rest && s.d > 0) {
                                    let y = s.q * s.d * (b.rep || 1);
                                    stats.totalYards += y;

                                    let setCats = getCategories(s.label);
                                    let finalType = setCats.type || blockCats.type || 'swim';
                                    let finalStroke = setCats.stroke || blockCats.stroke || wDefaultStroke;

                                    if(stats.type[finalType] !== undefined) stats.type[finalType] += y;
                                    if(stats.stroke[finalStroke] !== undefined) stats.stroke[finalStroke] += y;

                                    let sys = getEnergySystem(s.label || sec.title, w.group);
                                    if(sys) {
                                        if(!stats.systems[sys]) stats.systems[sys] = 0;
                                        stats.systems[sys] += y;
                                    }
                                }
                            });
                        });
                    });
                }
            });
            return stats;
        });

        let typeChartInst = null;
        let strokeChartInst = null;
        let energySystemChartInst = null;

        function renderCharts() {
            const tCtx = document.getElementById('typeChart');
            const sCtx = document.getElementById('strokeChart');
            const eCtx = document.getElementById('energySystemChart');
            
            if(!tCtx || !sCtx || !eCtx || typeof Chart === 'undefined') return;

            if(typeChartInst) typeChartInst.destroy();
            if(strokeChartInst) strokeChartInst.destroy();
            if(energySystemChartInst) energySystemChartInst.destroy();

            const data = analyticsStats.value;

            Chart.defaults.font.family = 'system-ui';
            Chart.defaults.font.weight = 'bold';

            typeChartInst = new Chart(tCtx, {
                type: 'doughnut',
                data: {
                    labels: ['Swim', 'Pull', 'Kick', 'Drill'],
                    datasets: [{
                        data: [data.type.swim, data.type.pull, data.type.kick, data.type.drill],
                        backgroundColor: ['#3b82f6', '#8b5cf6', '#0ea5e9', '#06b6d4'],
                        borderWidth: 0
                    }]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
            });

            strokeChartInst = new Chart(sCtx, {
                type: 'doughnut',
                data: {
                    labels: ['Free', 'Back', 'Breast', 'Fly', 'IM', 'Stroke'],
                    datasets: [{
                        data: [data.stroke.free, data.stroke.back, data.stroke.breast, data.stroke.fly, data.stroke.im, data.stroke.stroke],
                        backgroundColor: ['#94a3b8', '#f59e0b', '#ec4899', '#ef4444', '#10b981', '#a855f7'],
                        borderWidth: 0
                    }]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
            });

            const sysLabels = Object.keys(data.systems);
            const sysData = Object.values(data.systems);
            
            energySystemChartInst = new Chart(eCtx, {
                type: 'doughnut',
                data: {
                    labels: sysLabels,
                    datasets: [{
                        data: sysData,
                        backgroundColor: ['#0ea5e9', '#f59e0b', '#ec4899', '#10b981', '#8b5cf6', '#ef4444', '#3b82f6'],
                        borderWidth: 0
                    }]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
            });
        }

        watch([currentView, analyticsGroup, analyticsStartDate, analyticsEndDate], () => {
            if (currentView.value === 'analytics') {
                Vue.nextTick(() => { renderCharts(); });
            }
        });

        // main-content-area gets recreated on every navigation (it has
        // :key="currentView", driving the page-transition animation), so
        // the inline styles set by enforceLayoutPositioning need
        // reapplying after each view change, not just once on mount.
        watch(currentView, () => { nextTick(enforceLayoutPositioning); });

        // SEASON PLAN ANALYTICS ENGINE
        let energyPlanChartInst = null;
        let sTypeChartInst = null;
        let sStrokeChartInst = null;

        function renderSeasonCharts() {
            if (seasonPlanTab.value !== 'analytics' || currentView.value !== 'plan-builder') return;
            
            const pCtx = document.getElementById('energyPlanChart');
            if (pCtx) {
                if (energyPlanChartInst) energyPlanChartInst.destroy();
                const labels = planForm.value.weeks.map(w => 'W' + w.weekNum);
                const datasets = [];
                const colors = ['#0ea5e9', '#f59e0b', '#ec4899', '#10b981', '#8b5cf6', '#ef4444'];
                
                selectedGroupSystems.value.forEach((sys, i) => {
                    datasets.push({ 
                        label: sys, 
                        data: planForm.value.weeks.map(w => w.systems[sys] || 0), 
                        backgroundColor: colors[i % colors.length] 
                    });
                });
                energyPlanChartInst = new Chart(pCtx, { 
                    type: 'bar', 
                    data: { labels, datasets }, 
                    options: { responsive: true, maintainAspectRatio: false, scales: { x: { stacked: true }, y: { stacked: true } } } 
                });
            }

            const tCtx = document.getElementById('seasonTypeChartCanvas'); 
            const sCtx = document.getElementById('seasonStrokeChartCanvas');
            
            if(tCtx && sCtx) {
                if(sTypeChartInst) sTypeChartInst.destroy(); 
                if(sStrokeChartInst) sStrokeChartInst.destroy();
                
                const startDate = planForm.value.start_date; 
                if (!startDate) return;
                const endD = new Date(startDate + 'T00:00:00');
                endD.setDate(endD.getDate() + planForm.value.weeks.length * 7 - 1); // last day of the last week
                const endStr = localDateStr(endD);
                
                let stats = { type: { swim: 0, pull: 0, kick: 0, drill: 0 }, stroke: { free: 0, back: 0, breast: 0, fly: 0, im: 0, stroke: 0 } };

                cloudWorkouts.value.forEach(w => {
                    if(w.group === planForm.value.group_name && w.practice_date >= startDate && w.practice_date <= endStr) {
                        let p = parseContentBlock(w.content, "1:30", "00:00"); 
                        let wDefaultStroke = (w.default_stroke || 'free').toLowerCase();
                        
                        p.forEach(sec => {
                            let blockCats = getCategories(sec.title);
                            sec.blocks.forEach(b => { 
                                b.sets.forEach(s => {
                                    if(!s.rest && s.d > 0) {
                                        let y = s.q * s.d * (b.rep || 1);
                                        let setCats = getCategories(s.label);
                                        let finalType = setCats.type || blockCats.type || 'swim'; 
                                        let finalStroke = setCats.stroke || blockCats.stroke || wDefaultStroke;
                                        if(stats.type[finalType] !== undefined) stats.type[finalType] += y;
                                        if(stats.stroke[finalStroke] !== undefined) stats.stroke[finalStroke] += y;
                                    }
                                }); 
                            });
                        });
                    }
                });

                sTypeChartInst = new Chart(tCtx, { 
                    type: 'doughnut', 
                    data: { 
                        labels: ['Swim', 'Pull', 'Kick', 'Drill'], 
                        datasets: [{ data: [stats.type.swim, stats.type.pull, stats.type.kick, stats.type.drill], backgroundColor: ['#3b82f6', '#8b5cf6', '#0ea5e9', '#06b6d4'], borderWidth: 0 }] 
                    }, 
                    options: { plugins: { legend: { position: 'bottom' } } } 
                });
                
                sStrokeChartInst = new Chart(sCtx, { 
                    type: 'doughnut', 
                    data: { 
                        labels: ['Free', 'Back', 'Breast', 'Fly', 'IM', 'Stroke'], 
                        datasets: [{ data: [stats.stroke.free, stats.stroke.back, stats.stroke.breast, stats.stroke.fly, stats.stroke.im, stats.stroke.stroke], backgroundColor: ['#94a3b8', '#f59e0b', '#ec4899', '#ef4444', '#10b981', '#a855f7'], borderWidth: 0 }] 
                    }, 
                    options: { plugins: { legend: { position: 'bottom' } } } 
                });
            }
        }
        
        watch(seasonPlanTab, () => { Vue.nextTick(renderSeasonCharts); });

        async function generateWithAI() {
            if(!aiPrompt.value.trim()) return;
            isAiLoading.value = true;
            
            try {
                const meetInstruction = activePlanContext.value?.weekData?.meet ? `CRITICAL CONTEXT: The team has a meet this week: "${activePlanContext.value.weekData.meet}". Adjust the intensity, provide race-pace work, or taper accordingly.` : '';
                const contextStr = `Target Group: ${group.value || 'None'}, Pool Type: ${poolType.value}, Focus: ${activePlanContext.value?.weekData?.focus || 'General Conditioning'}, Default Stroke: ${defaultStroke.value}. ${meetInstruction} CRITICAL INSTRUCTION: Analyze the provided history of past workouts. You MUST adopt the exact coaching terminology, abbreviation style, and set structures used in this history.`;
                
                let historyStr = "No previous workouts found.";
                if (group.value) {
                    const recent = cloudWorkouts.value
                        .filter(w => w.group === group.value)
                        .sort((a,b) => b.practice_date.localeCompare(a.practice_date))
                        .slice(0, 100);

                    if (recent.length > 0) {
                        historyStr = recent.map((w, i) => `Workout ${i + 1} (${w.practice_date} - ${w.title}):\n${w.content}`).join("\n\n");
                    }
                }
                
                const { data: { session } } = await client.auth.getSession();
                
                const response = await fetch("https://nzrzcbxxqxwktocrmplg.supabase.co/functions/v1/generate-workout", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${session?.access_token || ''}`,
                        "apikey": "sb_publishable_IENWSv_n2kZ1yR2-VmV8ew_pljwvLdt"
                    },
                    body: JSON.stringify({
                        prompt: aiPrompt.value, 
                        context: contextStr, 
                        history: historyStr
                    })
                });

                if (!response.ok) {
                    const errText = await response.text();
                    throw new Error(`Server Error ${response.status}: ${errText}`);
                }

                const data = await response.json();
                
                if(input.value && !input.value.endsWith('\n\n')) {
                    input.value += '\n\n';
                }
                input.value += "=== AI GENERATED PROGRESSION ===\n" + data.result;

            } catch(err) {
                alert("AI Generation Error: " + err.message);
            }
            
            isAiLoading.value = false;
            showAiModal.value = false;
            aiPrompt.value = "";
        }

        return {
            user, login, signingIn, signInError, logout, switchAccount, currentView, mobileNavOpen, navMenuRef, activeNavCategory, drawerRef, printTarget, joinCode, teamPassword,
            hasPendingInvite, isProcessingInvite, isCreatingVault, submitVaultSetupAndCheckout, currentWorkoutId, fontSize, teamLogoUrl, isUploadingLogo, uploadLogo, deleteLogo,
            teamColors, saveColors, themeMode, themePreference, setThemePreference,
            myTeamPlan, myTeamSubStatus, myTeamTrialEnds, myTeamCanceledAt, planStatusDisplay, trialDaysLeft, openBillingPortal, hasFeature, demoTierOverride,
            todayAttendancePercent, todayAttendanceByGroup, nextUpcomingMeet, greetingTimeOfDay, getLocalTodayStr,
            exportRosterCsv, exportAttendanceCsv, exportMeetResultsCsv, exportCalendarIcs, exportMeetEntriesHy3,
            exportAttendancePdf, exportCalendarPdf,
            myTeamSetupCompleted, setupTeamName, setupLocation, isSavingSetup, completeTeamSetup,
            textInviteLink, emailInviteLink, showInviteShareMenu,
            athleteShareMenuFor, copyAthleteLink, textAthleteLink, emailAthleteLink, joinAsAthleteViaLink,
            coachRequestPending, coachRequestBlockedMessage, pendingCoachRequests, requestCoachAccessViaLink, decideCoachRequest,
            vaultSetupName, vaultSetupLocation, vaultSetupColors, vaultSetupPlan, vaultSetupAnnual,
            treeLayout, title, group, poolType, defaultStroke, workoutVisibility, workoutFontSize, printWorkoutSheet, printCalendarSheet, printWatermarkPositions, calendarWatermarkPositions, publicWorkouts, unit, start, base, input, parsed, totalYards, duration, cloudWorkouts, coachName, practiceDate,
            seasonPlans, activePlanContext, teamGroupsList, staffList, planForm, newGroupName, myRole, myTeam,
            filterGroup, workoutsTab, pastRangeStart, pastRangeEnd, filteredWorkouts, todaysWorkouts, upcomingWorkouts, pastWorkouts, getWeekDateRange,
            formatTime, formattedStartTime, save, isSaving, loadWorkout, startNewWorkout, formatPracticeDate, startNewPlan, editPlan, addWeek, savePlan, deletePlan, deleteWorkout,
            addGroup, isAddingGroup, updateGroupStartTime, deleteGroup, removeStaff, changeRole, copyInviteLink, showInviteQRCode, showQRCode, qrCodeDataUrl, closeQRCode, joinTeam, discardDraft, loadStaff, visibleStaffList,
            showTimeWheelFor, wheelHour, wheelMinute, wheelAmPm, formatTime12h, openTimeWheel, closeTimeWheel, confirmTimeWheel, openTimeWheelGeneric, confirmTimeWheelGeneric,
            hasDraft, resumeDraft, currentSetPace, updateCursor, stressScore, stressColor,
            analyticsGroup, analyticsStartDate, analyticsEndDate, analyticsStats, resetAnalyticsDates,
            showAiModal, aiPrompt, isAiLoading, generateWithAI,
            showTranslateModal, translateTargetLang, translatedWorkout, isTranslating, translateLanguages, translateWorkout, openTranslateModal, copyTranslatedWorkout,
            isImportingPdf, pdfImportProgress, triggerPdfUpload, importPdf,
            selectedGroupSystems, addEnergySystem, removeEnergySystem, saveGroupSystems, calculateWeekTotal, seasonPlanTab,
            addAlias, removeAlias, saveGroupAliases, editorSystemTotals,
            selectedGroupForEdit, openGroupDetails, openGroupDetailsForAttendance, dragStart, drop, draggedGroupIndex, importSourceGroup, importSystemsAndAliases, laneCount, isRandomizingLanes, laneAssignments, randomizeLanes,
            isParent, isOffice, isAthlete, secToTime,
            myGroupConversations, openGroupConvoId, groupConversationThread, loadMyGroupConversations, startGroupChatWithCoach, openGroupConversationThread, closeGroupConversation, sendGroupMessage,
            messageAthleteSwimmerId, coachGroupConversations, loadCoachGroupConversations,
            accountsList, accountSearchQuery, filteredAccounts, loadAccounts, promoteToCoach, promoteToOffice, demoteToParent,
            familyAccountsMap, expandedAccountId, accountSwimmersMap, swimmerToAddId, loadFamilyAccounts, toggleAccountExpand,
            unlinkedSwimmersFor, saveFamilyAccount, updateSwimmerDetails, addSwimmerToAccount, removeSwimmerFromAccount,
            showSwimmerProfileFor, openSwimmerProfile, closeSwimmerProfile, paymentStatusForSwimmer, paymentStatusForAccount,
            swimmerTopTimes, isLoadingTopTimes, showSwimmerTopTimesFor, openSwimmerTopTimesModal, closeSwimmerTopTimesModal,
            teamModules, layoutDraft, draggedLayoutIndex, openLayoutEditor, toggleLayoutModule, layoutDragStart, layoutDrop, saveLayout,
            pushSupported, pushSubscribed, notificationPrefs, myNotificationTypes, enablePushNotifications, disablePushNotifications, toggleNotificationPref, openSettings,
            showPushPrompt, acceptPushPrompt, dismissPushPrompt,
            announcementGroups, announcementFile, isUploadingAttachment, announcementTitle, announcementBody, sendingAnnouncement, sendMessage, openMessages, attachmentType,
            messageTarget, messageFamilyId, directRecipientSearch, directRecipientMatches, broadcastHistory, conversationsList, openConversationId, conversationThread, conversationReply, conversationReplyFile,
            openConversationThread, sendConversationReply, unsubscribeFromConversation, unsubscribeFromAnnouncements,
            dmEnabledCoaches, myConversations, openParentConvoId, selectedCoachForNewConvo, loadDmEnabledCoaches, loadMyConversations, openParentConversationThread, closeParentConversation, startConversationWithCoach,
            coachGroupLinksMap, myAssignedGroups, toggleCoachGroup,
            calendarEvents, newCalendarEvent, showNewCalendarEventForm, upcomingCalendarEvents, postableGroups, createCalendarEvent, deleteCalendarEvent,
            entriesViewMode, entriesGroupFilter, entriesEventFilter, newEntrySwimmerId, meetEntryGroups, enterableSwimmers, filteredMeetEvents, entriesForSwimmer, entriesForEvent, addMeetEntry, removeMeetEntry, rosterExportGroup, groupDetailTab, groupDetailAttendanceOnly,
            expandedSwimmerId, toggleSwimmerExpand, eventsJoinableBy, isEnteredIn, toggleSwimmerEventEntry, groupColorFor,
            meetParticipationList, participationFor, setParticipation, updateMeetSetting, parentMeetParticipation,
            calendarViewDate, calendarVisibilityFilter, selectedCalendarDay, calendarMonthLabel, calendarGridDays, eventsByDate,
            prevMonth, nextMonth, goToToday, openCalendarDay, closeCalendarDay, addEventOnDay,
            navModules, drawerNavModules, selectModule, navigateTo, isPageLoading, loadCalendarEvents, mobileDrawerExpanded,
            swimmers, newSwimmer, teamParents, parentLinksBySwimmer, loadSwimmers, addSwimmer, isAddingSwimmer, deleteSwimmer, updateSwimmerGroup, linkParentToSwimmer, unlinkParent,
            attendanceDate, attendanceGroupFilter, attendanceMap, filteredAttendanceSwimmers, loadAttendanceForDate, setAttendance,
            attendanceMarkGroup, groupAttendanceSummary,
            swimmersByGroup, swimmerAttendancePercent, loadAttendanceSummary,
            showSwimmerHistoryFor, swimmerHistoryRecords, openSwimmerHistory, closeSwimmerHistory, updateHistoricalAttendance,
            seasonsList, selectedSeasonId, selectedSeasonName, showNewSeasonForm, newSeasonName, newSeasonStart, newSeasonEnd, loadSeasons, addSeason,
            meetsList, upcomingMeetsList, pastMeetsList, newMeet, selectedMeet, coachEntryDeadlinePassed, meetDetailTab, meetEventsList, newMeetEvent, meetEntriesList, overrideTimes, exportMeetEventsCsv, deleteMeet,
            meetDeadlineDraft, saveMeetDeadlines,
            quickBuild, quickBuildDistances, quickBuildGenders, toggleQuickDistance, toggleQuickGender, quickBuildEvents, isQuickBuilding, genderLabel, ageRangeLabel,
            meetResultsList, resultsForEvent, newResultSwimmerId, newResultTime, isAddingResult, addMeetResult, deleteMeetResult, formatSwimTime,
            detectedImportTeams, confirmTeamSelection,
            loadMeets, createMeet, isCreatingMeet, openMeetDetail, addMeetEvent, deleteMeetEvent, pendingEntriesCount, swimmerName, eventLabel, approveMeetEntry, declineMeetEntry,
            myLinkedSwimmers, parentMeetEntryTarget, parentMeetEntryEvents, parentEntryDeadlinePassed, openParentMeetEntry, entryExistsFor, entryStatusFor, requestMeetEntry,
            importState, importPreview, importColumns, triggerGenericImportUpload, handleGenericImport, confirmImport, resetImport
        };
    }
}).mount("#app");
