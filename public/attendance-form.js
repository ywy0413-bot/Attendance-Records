// 버전 확인 로그
console.log('Attendance Form Version: 2026-10-21-v2');

// 당직휴식은 신고 화면에서만 평일/금요일로 나눈다.
// 8-5제라 금요일 당직의 휴식 상한은 1시간이고 평일 당직은 2시간이다. 상한이
// 다르니 고르는 단계에서 갈라야 잘못된 신고를 막을 수 있다.
// 다만 메일 제목과 누계 집계는 종전과 같아야 하므로(근태 Agent가 제목의 근태
// 종류를 그대로 읽고, attendance-stats 는 '당직휴식'을 누계에서 제외한다),
// 검증이 끝나면 값을 다시 '당직휴식' 하나로 되돌려 저장·발송한다.
const NIGHT_DUTY_REST = '당직휴식';
const NIGHT_DUTY_REST_MON_THU = '월-목 당직휴식';
// 선택지 이름을 '평일 당직휴식'에서 바꾸기 전 값(2026-10-21). 금요일도 평일이라
// 어느 쪽인지 헷갈려 바꿨다. Hosting 캐시에 옛 HTML 이 남아 있으면 당분간 이 값이
// 올라오므로, 검증과 상한 판정에서 함께 받아 신고가 막히지 않게 한다.
const NIGHT_DUTY_REST_MON_THU_LEGACY = '평일 당직휴식';
const NIGHT_DUTY_REST_FRIDAY = '금요일 당직휴식';
const NIGHT_DUTY_REST_MAX_MINUTES = {
    [NIGHT_DUTY_REST_MON_THU]: 120,
    [NIGHT_DUTY_REST_MON_THU_LEGACY]: 120,
    [NIGHT_DUTY_REST_FRIDAY]: 60,
};

function isMonThuDutyRest(type) {
    return type === NIGHT_DUTY_REST_MON_THU || type === NIGHT_DUTY_REST_MON_THU_LEGACY;
}

function isNightDutyRest(type) {
    return type === NIGHT_DUTY_REST
        || isMonThuDutyRest(type)
        || type === NIGHT_DUTY_REST_FRIDAY;
}

// 한국 공휴일 (2025-2030년)
const holidays2025 = [
    // 2025년
    '2025-01-01', // 신정
    '2025-01-28', '2025-01-29', '2025-01-30', // 설날 연휴
    '2025-03-01', // 삼일절
    '2025-05-05', // 어린이날
    '2025-05-06', // 대체공휴일
    '2025-06-06', // 현충일
    '2025-08-15', // 광복절
    '2025-10-03', // 개천절
    '2025-10-06', '2025-10-07', '2025-10-08', // 추석 연휴
    '2025-10-09', // 한글날
    '2025-12-25', // 성탄절

    // 2026년
    '2026-01-01', // 신정
    '2026-02-16', '2026-02-17', '2026-02-18', // 설날 연휴
    '2026-03-01', // 삼일절
    '2026-05-05', // 어린이날
    '2026-05-24', // 석가탄신일
    '2026-05-25', // 대체공휴일
    '2026-06-06', // 현충일
    '2026-08-15', // 광복절
    '2026-09-24', '2026-09-25', '2026-09-26', // 추석 연휴 (토요일과만 겹쳐 대체공휴일 없음)
    '2026-10-03', // 개천절
    '2026-10-05', // 대체공휴일(개천절이 토요일과 겹침)
    '2026-10-09', // 한글날
    '2026-12-25', // 성탄절

    // 2027년
    '2027-01-01', // 신정
    '2027-02-06', '2027-02-07', '2027-02-08', // 설날 연휴
    '2027-02-09', // 대체공휴일
    '2027-03-01', // 삼일절
    '2027-05-05', // 어린이날
    '2027-05-13', // 석가탄신일
    '2027-06-06', // 현충일
    '2027-08-15', // 광복절
    '2027-10-03', // 개천절
    '2027-10-09', // 한글날
    '2027-10-14', '2027-10-15', '2027-10-16', // 추석 연휴
    '2027-10-18', // 대체공휴일
    '2027-12-25', // 성탄절

    // 2028년
    '2028-01-01', // 신정
    '2028-01-26', '2028-01-27', '2028-01-28', // 설날 연휴
    '2028-03-01', // 삼일절
    '2028-05-02', // 석가탄신일
    '2028-05-05', // 어린이날
    '2028-06-06', // 현충일
    '2028-08-15', // 광복절
    '2028-10-02', '2028-10-03', '2028-10-04', // 추석 연휴 (개천절 포함)
    '2028-10-09', // 한글날
    '2028-12-25', // 성탄절

    // 2029년
    '2029-01-01', // 신정
    '2029-02-12', '2029-02-13', '2029-02-14', // 설날 연휴
    '2029-03-01', // 삼일절
    '2029-05-05', // 어린이날
    '2029-05-20', // 석가탄신일
    '2029-05-21', // 대체공휴일
    '2029-06-06', // 현충일
    '2029-08-15', // 광복절
    '2029-09-21', '2029-09-22', '2029-09-23', // 추석 연휴
    '2029-09-24', // 대체공휴일
    '2029-10-03', // 개천절
    '2029-10-09', // 한글날
    '2029-12-25', // 성탄절

    // 2030년
    '2030-01-01', // 신정
    '2030-02-02', '2030-02-03', '2030-02-04', // 설날 연휴
    '2030-02-05', // 대체공휴일
    '2030-03-01', // 삼일절
    '2030-05-05', // 어린이날
    '2030-05-09', // 석가탄신일
    '2030-06-06', // 현충일
    '2030-08-15', // 광복절
    '2030-09-11', '2030-09-12', '2030-09-13', // 추석 연휴
    '2030-10-03', // 개천절
    '2030-10-09', // 한글날
    '2030-12-25'  // 성탄절
];

// 근무일 판정: 주말도 공휴일도 아닌 날
function isWorkdayStr(dateStr) {
    if (!dateStr) return false;
    const d = new Date(`${dateStr}T00:00:00`);
    if (Number.isNaN(d.getTime())) return false;
    const dow = d.getDay();                 // 0=일 … 6=토
    if (dow === 0 || dow === 6) return false;
    return !holidays2025.includes(dateStr);
}

// 금요일 당직휴식을 쓸 수 있는 날: 금요일 당일, 또는 그 다음 근무일.
//
// "다음 근무일"을 요일로 못 박지 않고 **직전 근무일이 금요일인 날**로 판정한다.
// 그러면 월요일이 공휴일이면 화요일이, 화요일까지 공휴일이면 수요일이 자동으로
// 걸린다. 연휴 길이를 따로 계산할 필요가 없다.
function isFridayDutyRestUsableDate(dateStr) {
    if (!isWorkdayStr(dateStr)) return false;
    const d = new Date(`${dateStr}T00:00:00`);
    if (d.getDay() === 5) return true;      // 금요일 당일

    const cursor = new Date(d);
    for (let i = 0; i < 14; i++) {          // 연휴가 길어도 2주면 충분하다
        cursor.setDate(cursor.getDate() - 1);
        const s = cursor.toLocaleDateString('sv-SE');
        if (isWorkdayStr(s)) return cursor.getDay() === 5;
    }
    return false;
}

// 시간/분 옵션 생성 (시작: 08~17, 종료: 08~18)
function generateTimeOptions() {
    const startHourSelect = document.getElementById('startHour');
    const startMinuteSelect = document.getElementById('startMinute');
    const endHourSelect = document.getElementById('endHour');
    const endMinuteSelect = document.getElementById('endMinute');

    // 시작 시간 옵션 생성 (08 ~ 17)
    for (let hour = 8; hour <= 17; hour++) {
        const hourValue = String(hour).padStart(2, '0');
        const startHourOption = document.createElement('option');
        startHourOption.value = hourValue;
        startHourOption.textContent = hourValue;
        startHourSelect.appendChild(startHourOption);
    }

    // 종료 시간 옵션 생성 (08 ~ 18)
    for (let hour = 8; hour <= 18; hour++) {
        const hourValue = String(hour).padStart(2, '0');
        const endHourOption = document.createElement('option');
        endHourOption.value = hourValue;
        endHourOption.textContent = hourValue;
        endHourSelect.appendChild(endHourOption);
    }

    // 분 옵션 생성 (00 ~ 59)
    for (let minute = 0; minute <= 59; minute++) {
        const minuteValue = String(minute).padStart(2, '0');

        const startMinuteOption = document.createElement('option');
        startMinuteOption.value = minuteValue;
        startMinuteOption.textContent = minuteValue;
        startMinuteSelect.appendChild(startMinuteOption);

        const endMinuteOption = document.createElement('option');
        endMinuteOption.value = minuteValue;
        endMinuteOption.textContent = minuteValue;
        endMinuteSelect.appendChild(endMinuteOption);
    }
}

// 페이지 로드 시 시간 옵션 생성
generateTimeOptions();

// 로그인한 사용자 정보 가져오기
let currentUserData = null;
async function loadCurrentUser() {
    if (currentUser) {
        try {
            const userDoc = await usersCollection.doc(currentUser.email).get();
            if (userDoc.exists) {
                currentUserData = userDoc.data();
            }
        } catch (error) {
            console.error('사용자 정보 로드 오류:', error);
        }
    } else {
        window.location.href = 'index.html';
    }
}

loadCurrentUser();

// 사유 선택 시 직접입력 필드 표시/숨김
document.getElementById('reasonSelect').addEventListener('change', function() {
    const customReasonGroup = document.getElementById('customReasonGroup');
    const customReasonInput = document.getElementById('customReason');

    if (this.value === '직접입력') {
        customReasonGroup.style.display = 'block';
        customReasonInput.required = true;
    } else {
        customReasonGroup.style.display = 'none';
        customReasonInput.required = false;
        customReasonInput.value = '';
    }
});

// 근태 내용 선택 시 시간 기본값 설정
document.getElementById('attendanceType').addEventListener('change', function() {
    const attendanceType = this.value;
    const startHourSelect = document.getElementById('startHour');
    const startMinuteSelect = document.getElementById('startMinute');
    const endHourSelect = document.getElementById('endHour');
    const endMinuteSelect = document.getElementById('endMinute');

    if (attendanceType === '출근지연') {
        // 출근지연 선택 시 시작 시간을 08:00으로 설정
        startHourSelect.value = '08';
        startMinuteSelect.value = '00';
    } else if (attendanceType === '조기퇴근') {
        // 조기퇴근 선택 시 종료시간의 분을 00분으로 설정
        endMinuteSelect.value = '00';
    } else if (isNightDutyRest(attendanceType)) {
        // 당직휴식 선택 시 시작시간과 종료시간의 분을 00분으로 설정
        startMinuteSelect.value = '00';
        endMinuteSelect.value = '00';
    }
});

// 폼 제출 처리
document.getElementById('attendanceForm').addEventListener('submit', async function(e) {
    e.preventDefault();

    // 시간 조합
    const startHour = document.getElementById('startHour').value;
    const startMinute = document.getElementById('startMinute').value;
    const endHour = document.getElementById('endHour').value;
    const endMinute = document.getElementById('endMinute').value;

    // 시작시간과 종료시간 유효성 검사
    if (!startHour || !startMinute || !endHour || !endMinute) {
        alert('시작시간과 종료시간을 모두 입력해주세요.');
        return;
    }

    const startTime = startHour && startMinute ? `${startHour}:${startMinute}` : '';
    const endTime = endHour && endMinute ? `${endHour}:${endMinute}` : '';

    // 사유 값 가져오기
    const reasonSelect = document.getElementById('reasonSelect').value;
    const reasonValue = reasonSelect === '직접입력'
        ? document.getElementById('customReason').value
        : reasonSelect;

    // 폼 데이터 수집
    if (!currentUserData) {
        await loadCurrentUser();
    }

    const attendanceData = {
        reporter: currentUser.email,
        reporterName: currentUserData?.name || currentUser.email,
        reporterEnglishName: currentUserData?.englishName || currentUser.email,
        attendanceType: document.getElementById('attendanceType').value,
        date: document.getElementById('date').value,
        startTime: startTime,
        endTime: endTime,
        reason: reasonValue,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
    };

    // 시간차 계산 (분 단위로 통일)
    let timeDuration = '';
    let durationText = '';
    let diffMinutes = 0;

    if (attendanceData.startTime && attendanceData.endTime) {
        const [startH, startM] = attendanceData.startTime.split(':').map(Number);
        const [endH, endM] = attendanceData.endTime.split(':').map(Number);
        const startMinutes = startH * 60 + startM;
        const endMinutes = endH * 60 + endM;
        diffMinutes = endMinutes - startMinutes;

        // 종료시간이 시작시간보다 이전이거나 같은 경우 오류
        if (diffMinutes <= 0) {
            alert('종료시간은 시작시간 이후여야 합니다');
            return;
        }

        // 근태 종류별 시간 제한 검증
        const attendanceType = attendanceData.attendanceType;

        if (attendanceType === '출근지연' || attendanceType === '조기퇴근' || attendanceType === '외출') {
            // 출근지연, 조기퇴근, 외출은 120분 미만
            if (diffMinutes >= 120) {
                alert('120분 미만으로만 사용이 가능합니다.');
                return;
            }
        } else if (isNightDutyRest(attendanceType)) {
            // 당직휴식 상한: 평일 120분, 금요일 60분 (8-5제)
            const limit = NIGHT_DUTY_REST_MAX_MINUTES[attendanceType] || 120;
            if (diffMinutes > limit) {
                alert(attendanceType === NIGHT_DUTY_REST_FRIDAY
                    ? '8-5제 기준 금요일 당직으로 인한 휴식은 최대 1시간 이내로 신고가 가능합니다'
                    : `${limit}분 이하로만 사용이 가능합니다.`);
                return;
            }
        }
        // 전일 야근은 시간 제한 없음

        // 분 단위로만 표시
        timeDuration = `(${diffMinutes}분)`;
        durationText = `${diffMinutes}분`;
    }

    // 금요일 당직으로 생긴 휴식은 금요일 당일 또는 그 다음 근무일에만 쓸 수 있다.
    if (attendanceData.attendanceType === NIGHT_DUTY_REST_FRIDAY
        && !isFridayDutyRestUsableDate(attendanceData.date)) {
        alert('금요일 당직으로 인한 휴식은 금요일 당일 또는 그 다음 근무일에만 신고가 가능합니다');
        return;
    }

    // 신고 화면에서만 나눈 것이므로 여기서 되돌린다. 아래 제목·본문·Firestore
    // 저장이 모두 이 값을 쓰므로, 한 곳에서 되돌리면 집계까지 종전과 같아진다.
    // 평일/금요일 구분은 별도 필드(nightDutyKind)로 남겨 메일 본문에만 덧붙인다.
    // 본문 유형 줄은 '당직휴식 (금요일 당직)' 이 되는데, 수집기들은 '당직휴식'을
    // 부분일치로 찾으므로 누계 제외는 그대로 유지된다.
    let typeDisplay = attendanceData.attendanceType;
    if (isNightDutyRest(attendanceData.attendanceType)) {
        if (attendanceData.attendanceType === NIGHT_DUTY_REST_FRIDAY) {
            attendanceData.nightDutyKind = '금요일 당직';
        } else if (isMonThuDutyRest(attendanceData.attendanceType)) {
            // 금요일도 평일이라 '평일 당직'으로는 어느 쪽인지 알 수 없다(2026-10-21).
            // 선택지와 메일 본문 모두 '월-목'으로 부른다. 저장값은 '당직휴식' 하나라
            // 과거 기록과 누계 집계는 그대로다.
            attendanceData.nightDutyKind = '월-목 당직';
        }
        attendanceData.attendanceType = NIGHT_DUTY_REST;
        typeDisplay = attendanceData.nightDutyKind
            ? `${NIGHT_DUTY_REST} (${attendanceData.nightDutyKind})`
            : NIGHT_DUTY_REST;
    }

    const timeDisplay = attendanceData.endTime
        ? `${attendanceData.startTime} ~ ${attendanceData.endTime} ${timeDuration}`
        : attendanceData.startTime;

    // 근태 사용일자가 오늘이 아닌 경우 확인 (로컬 시간 기준)
    const today = new Date();
    const localToday = new Date(today.getFullYear(), today.getMonth(), today.getDate())
        .toLocaleDateString('sv-SE'); // YYYY-MM-DD 형식
    if (attendanceData.date !== localToday) {
        if (!confirm('근태 사용일자가 오늘이 아닙니다. 날짜를 수정하시려면 취소 버튼을 눌러주시고, 날짜 수정없이 계속 진행하시려면 확인 버튼을 눌러주세요.')) {
            return; // 취소하면 제출 중단
        }
    }

    // 이메일 제목
    const emailSubject = `[근태공유] ${attendanceData.reporterEnglishName}(${attendanceData.date}, ${attendanceData.attendanceType}, ${durationText})`;

    // 확인 팝업 표시
    const confirmMessage = `${emailSubject}

1. 신고자: ${attendanceData.reporterEnglishName}
2. 근태 내용: ${typeDisplay}
3. 일자: ${attendanceData.date}
4. 시간: ${timeDisplay}
5. 사유: ${attendanceData.reason}

이메일로 발송됩니다.`;

    if (!confirm(confirmMessage)) {
        return; // 취소하면 제출 중단
    }

    const messageDiv = document.getElementById('message');
    messageDiv.className = 'message';
    messageDiv.textContent = '제출 중...';
    messageDiv.style.display = 'block';

    try {
        // Firestore에 저장하고 문서 참조 가져오기
        const docRef = await attendanceRecordsCollection.add(attendanceData);

        // 이메일 발송 상태 추적 변수
        let emailSent = false;
        let emailError = null;

        // 이메일 발송 API 호출 - 30초 타임아웃 (Render 무료 티어 서버 시작 시간 포함)
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 30000);

            const emailResponse = await fetch('https://asia-northeast3-attendance-records-375b6.cloudfunctions.net/sendAttendanceEmail', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(attendanceData),
                signal: controller.signal
            });

            clearTimeout(timeoutId);

            if (emailResponse.ok) {
                console.log('이메일이 성공적으로 발송되었습니다.');
                emailSent = true;
            } else {
                const errorText = await emailResponse.text();
                console.error('이메일 발송 실패:', errorText);
                emailError = `서버 응답 오류: ${errorText}`;
            }
        } catch (error) {
            if (error.name === 'AbortError') {
                console.log('이메일 발송 시간 초과 (서버가 실행되지 않았을 수 있습니다)');
                emailError = '이메일 발송 시간 초과 (서버 응답 없음)';
            } else {
                console.error('이메일 발송 오류:', error);
                emailError = error.message;
            }
            // 이메일 발송 실패해도 신고는 완료된 것으로 처리
        }

        // Firestore에 이메일 발송 상태 업데이트
        await attendanceRecordsCollection.doc(docRef.id).update({
            emailSent: emailSent,
            emailSentAt: emailSent ? firebase.firestore.FieldValue.serverTimestamp() : null,
            emailError: emailError
        });

        // 결과 팝업 표시 (신고는 저장됐어도 메일이 실패할 수 있으므로 구분해서 안내)
        if (emailSent) {
            alert('메일이 성공적으로 발송되었습니다.');
        } else {
            alert('신고 내용은 저장되었으나 메일 발송에 실패했습니다.\n\n'
                + '사유: ' + (emailError || '알 수 없음') + '\n\n'
                + '인사팀에 알려주시면 재발송 처리됩니다.');
        }

        // 폼 초기화
        document.getElementById('attendanceForm').reset();

        // 메인 페이지로 이동
        window.location.href = 'main.html';
    } catch (error) {
        console.error('근태 신고 오류:', error);
        messageDiv.className = 'message error';
        messageDiv.textContent = '오류가 발생했습니다: ' + error.message;
    }
});

// 오늘 날짜를 기본값으로 설정 (로컬 시간 기준)
const today = new Date();
const localToday = new Date(today.getFullYear(), today.getMonth(), today.getDate())
    .toLocaleDateString('sv-SE'); // YYYY-MM-DD 형식

// Flatpickr로 달력 초기화 (공휴일 표시)
flatpickr("#date", {
    locale: "ko",
    dateFormat: "Y-m-d",
    defaultDate: localToday,
    disableMobile: true, // 모바일에서도 커스텀 달력 사용 (공휴일 표시를 위해)
    onDayCreate: function(dObj, dStr, fp, dayElem) {
        // 로컬 날짜로 변환 (시간대 문제 방지)
        const year = dayElem.dateObj.getFullYear();
        const month = String(dayElem.dateObj.getMonth() + 1).padStart(2, '0');
        const day = String(dayElem.dateObj.getDate()).padStart(2, '0');
        const dateStr = `${year}-${month}-${day}`;

        // 공휴일 체크
        if (holidays2025.includes(dateStr)) {
            dayElem.classList.add('holiday');
        }
    }
});
