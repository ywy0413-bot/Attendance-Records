// 1세대(v1) API를 명시적으로 가져온다. firebase-functions v5부터 루트 진입점이
// 2세대(v2) API로 바뀌었으므로, /v1 서브패스를 써야 functions.region()이 유지된다.
const functions = require('firebase-functions/v1');
const admin = require('firebase-admin');
const sgMail = require('@sendgrid/mail');
const ALLOWED_ORIGINS = [
    'https://attendance-records-375b6.web.app',
    'https://attendance-records-375b6.firebaseapp.com'
];
const cors = require('cors')({
    origin: (origin, callback) => {
        if (!origin || ALLOWED_ORIGINS.includes(origin)) {
            callback(null, true);
        } else {
            callback(new Error('허용되지 않은 출처입니다.'));
        }
    }
});

admin.initializeApp();

function getConfig() {
    return {
        apiKey: process.env.SENDGRID_API_KEY,
        fromEmail: process.env.FROM_EMAIL || 'gwp@envision.co.kr',
        toEmail: process.env.TO_EMAIL || 'envision@envision.co.kr'
    };
}

// 관리자가 '이미 지난 신고'를 재발송할 때는 전사로 다시 뿌리지 않는다.
// 수신자는 신고자 본인(본인 확인용), 참조는 아래 두 사람이다.
//
// 참조에 반드시 근태 통계 수집 메일함이 들어가야 한다. 통계는
// wyyu@envision.co.kr 의 '근태 자동화' 폴더를 읽어 만들어지는데, 재발송은
// 애초에 원래 발송이 실패했을 때 쓰는 기능이라 그 신고가 수집되는 유일한
// 기회다. 여기서 빠지면 근태 누계·차감·보고서에서 통째로 사라진다.
// 발신 주소(gwp)는 자기 메일을 받지 않으므로 참조로 쓸 수 없다.
const PAST_RESEND_CC = (process.env.PAST_RESEND_CC
    || 'wyyu@envision.co.kr,brkwon@envision.co.kr')
    .split(',').map((addr) => addr.trim()).filter(Boolean);

function todayKST() {
    return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// lastDate: 신고의 마지막 날(YYYY-MM-DD). 휴가가 여러 날이면 종료일을 쓴다.
// 아직 안 끝난 휴가는 전사가 알아야 하므로 어제 이전인 건만 바꾼다.
function resolveRecipients({ isResend, reporter, lastDate, toEmail }) {
    const isPast = Boolean(lastDate) && lastDate < todayKST();
    if (!isResend || !isPast || !reporter || !reporter.includes('@')) {
        return { to: toEmail };
    }
    const cc = PAST_RESEND_CC.filter((addr) => addr !== reporter);
    return cc.length ? { to: reporter, cc } : { to: reporter };
}

async function resolveReporterName(reporter, reporterEnglishName, reporterName) {
    if (!reporter) return { reporterEnglishName, reporterName };
    const isEmail = (val) => val && val.includes('@');
    if (isEmail(reporterEnglishName) || isEmail(reporterName)) {
        try {
            const db = admin.firestore();
            const userDoc = await db.collection('users').doc(reporter).get();
            if (userDoc.exists) {
                const data = userDoc.data();
                return {
                    reporterEnglishName: data.englishName || reporterEnglishName,
                    reporterName: data.name || reporterName
                };
            }
        } catch (e) {
            console.error('사용자 이름 조회 오류:', e.message);
        }
    }
    return { reporterEnglishName, reporterName };
}

// 휴가 종류별 고정 휴가일수 (전일휴가/경조휴가는 일수가 가변이라 제외)
// 메일 제목은 leaveType과 leaveDays를 그대로 조합하므로, 둘이 어긋나면 제목이 틀린 채 발송된다.
// 클라이언트 검증을 우회했거나 과거의 잘못된 기록을 재발송하는 경우까지 여기서 막는다.
const FIXED_LEAVE_DAYS = {
    '반차휴가': 0.5,
    '반반차휴가': 0.25,
    '반차휴가 + 반반차 휴가': 0.75
};

// 종류 문자열의 공백 차이('반반차휴가' vs '반반차 휴가')로 검증이 빗나가지 않도록 정규화해서 찾는다.
function getExpectedLeaveDays(leaveType) {
    const key = String(leaveType || '').replace(/\s+/g, '');
    const match = Object.keys(FIXED_LEAVE_DAYS).find(t => t.replace(/\s+/g, '') === key);
    return match ? FIXED_LEAVE_DAYS[match] : null;
}

// 휴가 신고 이메일 발송
exports.sendLeaveEmail = functions
    .region('asia-northeast3')
    .https.onRequest((req, res) => {
        cors(req, res, async (corsError) => {
            // cors 미들웨어는 허용되지 않은 출처일 때 next(err)로 에러를 넘긴다.
            // 이를 받지 않으면 CORS 헤더 없이 본문이 그대로 실행돼 메일이 발송된다.
            if (corsError) {
                console.warn('✗ 허용되지 않은 출처 차단:', req.headers.origin);
                return res.status(403).json({ success: false, message: '허용되지 않은 출처입니다.' });
            }
            if (req.method !== 'POST') {
                return res.status(405).json({ error: 'Method not allowed' });
            }
            console.log('▶ 휴가 신고 이메일 발송 요청');
            try {
                const { apiKey, fromEmail, toEmail } = getConfig();
                if (!apiKey) throw new Error('SendGrid API key가 설정되지 않았습니다');
                sgMail.setApiKey(apiKey);

                const {
                    reporter, reporterName, reporterEnglishName,
                    leaveType, leaveDays, startDate, endDate,
                    startTime, endTime, reason, isResend
                } = req.body;

                // 휴가 종류와 휴가일수가 어긋나면 제목이 잘못 나가므로 발송 자체를 막는다.
                const expectedLeaveDays = getExpectedLeaveDays(leaveType);
                if (expectedLeaveDays !== null && parseFloat(leaveDays) !== expectedLeaveDays) {
                    const mismatchMessage = `휴가 종류(${leaveType})와 휴가일수(${leaveDays}일)가 일치하지 않습니다. `
                        + `${leaveType}는 ${expectedLeaveDays}일이어야 합니다.`;
                    console.warn('✗ 휴가종류/휴가일수 불일치로 발송 차단:', mismatchMessage);
                    return res.status(400).json({ success: false, message: mismatchMessage });
                }

                const resolved = await resolveReporterName(reporter, reporterEnglishName, reporterName);
                const finalEnglishName = resolved.reporterEnglishName;

                const dateDisplay = startDate === endDate
                    ? startDate
                    : `${startDate} ~ ${endDate}`;

                const timeRow = leaveType === '전일휴가' ? '' : `
                    <div class="info-row">
                        <span class="label">4. 시간:</span>
                        <span class="value">${startTime} ~ ${endTime}</span>
                    </div>`;

                const reasonRow = reason ? `
                    <div class="info-row" style="background: #fff9e6; border-left: 3px solid #667eea; padding: 15px;">
                        <div style="font-weight: bold; color: #667eea; margin-bottom: 8px;">* 공유사항</div>
                        <div style="color: #333; white-space: pre-wrap;">${reason}</div>
                    </div>` : '';

                const emailTitle = leaveType === '경조휴가' ? '[경조휴가]' : '[휴가신고]';
                const emailSubject = `${emailTitle} ${finalEnglishName}(${startDate}, ${leaveType}, ${leaveDays}일)`;
                const emailBody = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        body { font-family: 'Malgun Gothic', sans-serif; line-height: 1.6; color: #333; }
        .container { max-width: 600px; margin: 0 auto; padding: 20px; }
        .content { background: #f9f9f9; padding: 20px; border: 1px solid #e0e0e0; }
        .info-row { margin: 15px 0; padding: 10px; background: white; border-radius: 5px; }
        .label { font-weight: bold; color: #667eea; display: inline-block; width: 100px; }
        .value { display: inline-block; }
        .footer { background: #f5f5f5; padding: 15px; text-align: center; font-size: 12px; color: #666; border-radius: 0 0 10px 10px; }
    </style>
</head>
<body>
    <div class="container">
        <div class="content">
            <div class="info-row">
                <span class="label">1. 신고자:</span>
                <span class="value">${finalEnglishName}</span>
            </div>
            <div class="info-row">
                <span class="label">2. 휴가일수:</span>
                <span class="value">${leaveDays}일</span>
            </div>
            <div class="info-row">
                <span class="label">3. 일자:</span>
                <span class="value">${dateDisplay}</span>
            </div>${timeRow}${reasonRow}
        </div>
        <div class="footer">
            <p>본 메일은 휴가/근태 신고 시스템에서 자동으로 발송된 메일입니다.</p>
            ${isResend ? '<p style="color: #f44336; font-weight: bold;">* 본 메일은 관리자에 의해 재발송된 메일이니 참고 부탁드립니다.</p>' : ''}
            <p><a href="https://attendance-records-375b6.web.app" style="color: #667eea; text-decoration: none; font-weight: bold;">휴가/근태 신고 시스템 바로가기</a></p>
        </div>
    </div>
</body>
</html>`;

                await sgMail.send({
                    ...resolveRecipients({
                        isResend,
                        reporter,
                        lastDate: endDate || startDate,
                        toEmail,
                    }),
                    from: { email: fromEmail, name: finalEnglishName },
                    subject: emailSubject,
                    html: emailBody
                });

                console.log('✓ 휴가신고 이메일 발송 성공:', emailSubject);
                res.status(200).json({ success: true, message: '휴가 신고가 성공적으로 제출되었습니다.' });

            } catch (error) {
                console.error('✗ 휴가 신고 처리 오류:', error.message);
                if (error.response) {
                    console.error('SendGrid 에러:', JSON.stringify(error.response.body));
                }
                res.status(500).json({ success: false, message: error.message });
            }
        });
    });

// 근태 신고 이메일 발송
exports.sendAttendanceEmail = functions
    .region('asia-northeast3')
    .https.onRequest((req, res) => {
        cors(req, res, async (corsError) => {
            // cors 미들웨어는 허용되지 않은 출처일 때 next(err)로 에러를 넘긴다.
            // 이를 받지 않으면 CORS 헤더 없이 본문이 그대로 실행돼 메일이 발송된다.
            if (corsError) {
                console.warn('✗ 허용되지 않은 출처 차단:', req.headers.origin);
                return res.status(403).json({ success: false, message: '허용되지 않은 출처입니다.' });
            }
            if (req.method !== 'POST') {
                return res.status(405).json({ error: 'Method not allowed' });
            }
            console.log('▶ 근태 신고 이메일 발송 요청');
            try {
                const { apiKey, fromEmail, toEmail } = getConfig();
                if (!apiKey) throw new Error('SendGrid API key가 설정되지 않았습니다');
                sgMail.setApiKey(apiKey);

                const {
                    reporter, reporterName, reporterEnglishName,
                    attendanceType, date, startTime, endTime,
                    reason, isResend, nightDutyKind
                } = req.body;

                // 당직휴식의 월~목/금요일 구분은 본문 유형 줄에만 덧붙인다. 제목과
                // attendanceType 은 '당직휴식' 그대로라 누계 제외 판정은 바뀌지 않는다.
                // 요청 값을 HTML 에 넣으므로 정해진 값만 받는다.
                // '평일 당직'은 '월-목 당직'으로 바꾸기 전 표기다(2026-10-21). 금요일도
                // 평일이라 어느 쪽인지 헷갈려 바꿨다. 브라우저에 캐시된 옛 폼이 아직 옛
                // 값을 보낼 수 있어, 라벨이 통째로 빠지지 않도록 함께 받는다.
                const NIGHT_DUTY_KINDS = ['월-목 당직', '금요일 당직', '평일 당직'];
                const typeDisplay = attendanceType === '당직휴식'
                    && NIGHT_DUTY_KINDS.includes(nightDutyKind)
                    ? `${attendanceType} (${nightDutyKind})`
                    : attendanceType;

                // 이메일 발송 불필요 기록 스킵
                if (attendanceType === '휴가차감' || req.body.isDeduction || req.body.noEmailRequired || req.body.isOutlookRecord) {
                    console.log('▶ 이메일 발송 불필요 기록 - 스킵:', attendanceType);
                    return res.status(200).json({ message: '이메일 발송 불필요 기록입니다.' });
                }

                const resolved = await resolveReporterName(reporter, reporterEnglishName, reporterName);
                const finalEnglishName = resolved.reporterEnglishName;

                let timeDisplay = startTime;
                let durationText = '';
                if (endTime) {
                    const [startH, startM] = startTime.split(':').map(Number);
                    const [endH, endM] = endTime.split(':').map(Number);
                    const diffMinutes = (endH * 60 + endM) - (startH * 60 + startM);
                    timeDisplay = `${startTime} ~ ${endTime} (${diffMinutes}분)`;
                    durationText = `${diffMinutes}분`;
                }

                const emailSubject = durationText
                    ? `[근태공유] ${finalEnglishName}(${date}, ${attendanceType}, ${durationText})`
                    : `[근태공유] ${finalEnglishName}(${date}, ${attendanceType})`;

                const emailBody = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        body { font-family: 'Malgun Gothic', sans-serif; line-height: 1.6; color: #333; }
        .container { max-width: 600px; margin: 0 auto; padding: 20px; }
        .content { background: #f9f9f9; padding: 20px; border: 1px solid #e0e0e0; }
        .info-row { margin: 15px 0; padding: 10px; background: white; border-radius: 5px; }
        .label { font-weight: bold; color: #667eea; display: inline-block; width: 100px; }
        .value { display: inline-block; }
        .footer { background: #f5f5f5; padding: 15px; text-align: center; font-size: 12px; color: #666; border-radius: 0 0 10px 10px; }
    </style>
</head>
<body>
    <div class="container">
        <div class="content">
            <div class="info-row">
                <span class="label">1. 신고자:</span>
                <span class="value">${finalEnglishName}</span>
            </div>
            <div class="info-row">
                <span class="label">2. 근태공유:</span>
                <span class="value">${typeDisplay}</span>
            </div>
            <div class="info-row">
                <span class="label">3. 일자:</span>
                <span class="value">${date}</span>
            </div>
            <div class="info-row">
                <span class="label">4. 시간:</span>
                <span class="value">${timeDisplay}</span>
            </div>
            <div class="info-row">
                <span class="label">5. 사유:</span>
                <span class="value">${reason}</span>
            </div>
        </div>
        <div class="footer">
            <p>본 메일은 휴가/근태 신고 시스템에서 자동으로 발송된 메일입니다.</p>
            ${isResend ? '<p style="color: #f44336; font-weight: bold;">* 본 메일은 관리자에 의해 재발송된 메일이니 참고 부탁드립니다.</p>' : ''}
            <p><a href="https://attendance-records-375b6.web.app" style="color: #667eea; text-decoration: none; font-weight: bold;">휴가/근태 신고 시스템 바로가기</a></p>
        </div>
    </div>
</body>
</html>`;

                await sgMail.send({
                    ...resolveRecipients({ isResend, reporter, lastDate: date, toEmail }),
                    from: { email: fromEmail, name: finalEnglishName },
                    subject: emailSubject,
                    html: emailBody
                });

                console.log('✓ 근태신고 이메일 발송 성공:', emailSubject);
                res.status(200).json({ success: true, message: '근태 신고가 성공적으로 제출되었습니다.' });

            } catch (error) {
                console.error('✗ 근태 신고 처리 오류:', error.message);
                if (error.response) {
                    console.error('SendGrid 에러:', JSON.stringify(error.response.body));
                }
                res.status(500).json({ success: false, message: error.message });
            }
        });
    });

// ─────────────────────────────────────────────────────────────
// 취소(삭제) 안내 이메일
//  - 근태통계/휴가통계 화면에서 삭제 시 호출된다.
//  - 원래 신고 제목을 미러링해 시스템(근태 에이전트)이 취소 대상을 특정할 수 있게 한다.
//    · 근태: [근태취소] EnglishName(date, attendanceType, duration)
//    · 휴가: [휴가취소] EnglishName(startDate, leaveType, leaveDays일)
// ─────────────────────────────────────────────────────────────

// 취소 메일 수신함 — 근태 에이전트가 스캔하는 시스템 메일함(신고 메일과 동일 목적지)
const CANCEL_TO = 'wyyu@envision.co.kr';

function cancelEmailBody(rows) {
    const infoRows = rows.map(([label, value]) => `
            <div class="info-row">
                <span class="label">${label}</span>
                <span class="value">${value}</span>
            </div>`).join('');
    return `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        body { font-family: 'Malgun Gothic', sans-serif; line-height: 1.6; color: #333; }
        .container { max-width: 600px; margin: 0 auto; padding: 20px; }
        .banner { background: #fdecea; color: #c0392b; font-weight: bold; padding: 10px 16px; border-radius: 8px 8px 0 0; }
        .content { background: #f9f9f9; padding: 20px; border: 1px solid #e0e0e0; }
        .info-row { margin: 15px 0; padding: 10px; background: white; border-radius: 5px; }
        .label { font-weight: bold; color: #c0392b; display: inline-block; width: 100px; }
        .value { display: inline-block; }
        .footer { background: #f5f5f5; padding: 15px; text-align: center; font-size: 12px; color: #666; border-radius: 0 0 10px 10px; }
    </style>
</head>
<body>
    <div class="container">
        <div class="banner">아래 신고 건이 취소되었습니다. 시스템 누적 집계에서 제외해 주세요.</div>
        <div class="content">${infoRows}</div>
        <div class="footer">
            <p>본 메일은 휴가/근태 신고 시스템의 삭제(취소) 처리로 자동 발송되었습니다.</p>
            <p><a href="https://attendance-records-375b6.web.app" style="color: #667eea; text-decoration: none; font-weight: bold;">휴가/근태 신고 시스템 바로가기</a></p>
        </div>
    </div>
</body>
</html>`;
}

// 근태 취소 이메일 발송
exports.cancelAttendanceEmail = functions
    .region('asia-northeast3')
    .https.onRequest((req, res) => {
        cors(req, res, async (corsError) => {
            // cors 미들웨어는 허용되지 않은 출처일 때 next(err)로 에러를 넘긴다.
            // 이를 받지 않으면 CORS 헤더 없이 본문이 그대로 실행돼 메일이 발송된다.
            if (corsError) {
                console.warn('✗ 허용되지 않은 출처 차단:', req.headers.origin);
                return res.status(403).json({ success: false, message: '허용되지 않은 출처입니다.' });
            }
            if (req.method !== 'POST') {
                return res.status(405).json({ error: 'Method not allowed' });
            }
            console.log('▶ 근태 취소 이메일 발송 요청');
            try {
                const { apiKey, fromEmail, toEmail } = getConfig();
                if (!apiKey) throw new Error('SendGrid API key가 설정되지 않았습니다');
                sgMail.setApiKey(apiKey);

                const {
                    reporter, reporterName, reporterEnglishName,
                    attendanceType, date, startTime, endTime, reason
                } = req.body;

                // 신고 메일이 나가지 않았던 기록(휴가차감/Outlook 직접입력 등)은 취소 메일도 스킵
                if (attendanceType === '휴가차감' || req.body.isDeduction || req.body.noEmailRequired || req.body.isOutlookRecord) {
                    console.log('▶ 이메일 발송 불필요 기록 - 취소 스킵:', attendanceType);
                    return res.status(200).json({ skipped: true, message: '이메일 발송 불필요 기록입니다.' });
                }

                const resolved = await resolveReporterName(reporter, reporterEnglishName, reporterName);
                const finalEnglishName = resolved.reporterEnglishName;

                let timeDisplay = startTime || '-';
                let durationText = '';
                if (startTime && endTime) {
                    const [startH, startM] = startTime.split(':').map(Number);
                    const [endH, endM] = endTime.split(':').map(Number);
                    const diffMinutes = (endH * 60 + endM) - (startH * 60 + startM);
                    timeDisplay = `${startTime} ~ ${endTime} (${diffMinutes}분)`;
                    durationText = `${diffMinutes}분`;
                }

                const emailSubject = durationText
                    ? `[근태취소] ${finalEnglishName}(${date}, ${attendanceType}, ${durationText})`
                    : `[근태취소] ${finalEnglishName}(${date}, ${attendanceType})`;

                const emailBody = cancelEmailBody([
                    ['1. 신고자:', finalEnglishName],
                    ['2. 근태공유:', attendanceType],
                    ['3. 일자:', date],
                    ['4. 시간:', timeDisplay],
                    ['5. 사유:', reason || '-']
                ]);

                await sgMail.send({
                    to: CANCEL_TO,
                    from: { email: fromEmail, name: finalEnglishName },
                    subject: emailSubject,
                    html: emailBody
                });

                console.log('✓ 근태취소 이메일 발송 성공:', emailSubject);
                res.status(200).json({ success: true, message: '근태 취소 메일이 발송되었습니다.' });

            } catch (error) {
                console.error('✗ 근태 취소 처리 오류:', error.message);
                if (error.response) {
                    console.error('SendGrid 에러:', JSON.stringify(error.response.body));
                }
                res.status(500).json({ success: false, message: error.message });
            }
        });
    });

// 휴가 취소 이메일 발송
exports.cancelLeaveEmail = functions
    .region('asia-northeast3')
    .https.onRequest((req, res) => {
        cors(req, res, async (corsError) => {
            // cors 미들웨어는 허용되지 않은 출처일 때 next(err)로 에러를 넘긴다.
            // 이를 받지 않으면 CORS 헤더 없이 본문이 그대로 실행돼 메일이 발송된다.
            if (corsError) {
                console.warn('✗ 허용되지 않은 출처 차단:', req.headers.origin);
                return res.status(403).json({ success: false, message: '허용되지 않은 출처입니다.' });
            }
            if (req.method !== 'POST') {
                return res.status(405).json({ error: 'Method not allowed' });
            }
            console.log('▶ 휴가 취소 이메일 발송 요청');
            try {
                const { apiKey, fromEmail, toEmail } = getConfig();
                if (!apiKey) throw new Error('SendGrid API key가 설정되지 않았습니다');
                sgMail.setApiKey(apiKey);

                const {
                    reporter, reporterName, reporterEnglishName,
                    leaveType, leaveDays, startDate, endDate,
                    startTime, endTime, reason
                } = req.body;

                // 신고 메일이 나가지 않았던 기록(Outlook 직접입력 등)은 취소 메일도 스킵
                if (req.body.noEmailRequired || req.body.isOutlookRecord) {
                    console.log('▶ 이메일 발송 불필요 기록 - 취소 스킵');
                    return res.status(200).json({ skipped: true, message: '이메일 발송 불필요 기록입니다.' });
                }

                const resolved = await resolveReporterName(reporter, reporterEnglishName, reporterName);
                const finalEnglishName = resolved.reporterEnglishName;

                const dateDisplay = startDate === endDate ? startDate : `${startDate} ~ ${endDate}`;
                // 취소 메일은 잘못된 신고를 되돌리는 수단이라 불일치해도 막지 않고 기록만 남긴다.
                const expectedCancelDays = getExpectedLeaveDays(leaveType);
                if (expectedCancelDays !== null && parseFloat(leaveDays) !== expectedCancelDays) {
                    console.warn(`▲ 취소 대상의 휴가종류/휴가일수 불일치: ${leaveType} / ${leaveDays}일 (기대: ${expectedCancelDays}일)`);
                }

                const timeDisplay = (leaveType === '전일휴가' || !startTime) ? '-' : `${startTime} ~ ${endTime}`;
                const emailTitle = leaveType === '경조휴가' ? '[경조취소]' : '[휴가취소]';
                const emailSubject = `${emailTitle} ${finalEnglishName}(${startDate}, ${leaveType}, ${leaveDays}일)`;

                const emailBody = cancelEmailBody([
                    ['1. 신고자:', finalEnglishName],
                    ['2. 휴가일수:', `${leaveDays}일`],
                    ['3. 휴가종류:', leaveType],
                    ['4. 일자:', dateDisplay],
                    ['5. 시간:', timeDisplay],
                    ['6. 사유:', reason || '-']
                ]);

                await sgMail.send({
                    to: CANCEL_TO,
                    from: { email: fromEmail, name: finalEnglishName },
                    subject: emailSubject,
                    html: emailBody
                });

                console.log('✓ 휴가취소 이메일 발송 성공:', emailSubject);
                res.status(200).json({ success: true, message: '휴가 취소 메일이 발송되었습니다.' });

            } catch (error) {
                console.error('✗ 휴가 취소 처리 오류:', error.message);
                if (error.response) {
                    console.error('SendGrid 에러:', JSON.stringify(error.response.body));
                }
                res.status(500).json({ success: false, message: error.message });
            }
        });
    });
