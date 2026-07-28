const DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta'];
const PERIODS = ['07:00–07:50', '07:50–08:40', '08:40–09:30', '09:50–10:40', '10:40–11:30'];

function byId(items) {
  return new Map(items.map(item => [item.id, item]));
}

function overlapsUnavailability(lesson, item) {
  if (!item.active || item.day !== lesson.day) return false;
  if (lesson.period < item.startPeriod || lesson.period > item.endPeriod) return false;
  return (item.type === 'room' && item.resourceId === lesson.roomId)
    || (item.type === 'teacher' && item.resourceId === lesson.teacherId);
}

export function validateSchedule(data) {
  const teachers = byId(data.teachers);
  const classes = byId(data.classes);
  const subjects = byId(data.subjects);
  const rooms = byId(data.rooms);
  const conflicts = [];
  const warnings = [];
  const seen = new Set();

  const pushConflict = (code, lessonIds, message) => {
    const key = `${code}:${[...lessonIds].sort().join(',')}`;
    if (seen.has(key)) return;
    seen.add(key);
    conflicts.push({ code, lessonIds, message });
  };

  for (const lesson of data.lessons) {
    const teacher = teachers.get(lesson.teacherId);
    const schoolClass = classes.get(lesson.classId);
    const subject = subjects.get(lesson.subjectId);
    const room = rooms.get(lesson.roomId);
    if (!teacher || !schoolClass || !subject || !room) {
      pushConflict('missing_reference', [lesson.id], 'A aula possui cadastro relacionado ausente.');
      continue;
    }
    if (room.capacity < schoolClass.size) {
      pushConflict('room_capacity', [lesson.id], `${room.name} comporta ${room.capacity} alunos, mas ${schoolClass.name} possui ${schoolClass.size}.`);
    }
    if (subject.requiredRoomType && room.type !== subject.requiredRoomType) {
      pushConflict('room_type', [lesson.id], `${subject.name} exige um ambiente do tipo ${subject.requiredRoomType}.`);
    }
    const unavailable = data.unavailability.find(item => overlapsUnavailability(lesson, item));
    if (unavailable) {
      pushConflict('unavailable_resource', [lesson.id], `A aula utiliza um recurso indisponível: ${unavailable.reason}.`);
    }
  }

  for (let index = 0; index < data.lessons.length; index += 1) {
    const first = data.lessons[index];
    for (let otherIndex = index + 1; otherIndex < data.lessons.length; otherIndex += 1) {
      const second = data.lessons[otherIndex];
      if (first.day !== second.day || first.period !== second.period) continue;
      if (first.teacherId === second.teacherId) {
        pushConflict('teacher_overlap', [first.id, second.id], `${teachers.get(first.teacherId)?.name || 'Professor'} está em duas aulas no mesmo horário.`);
      }
      if (first.classId === second.classId) {
        pushConflict('class_overlap', [first.id, second.id], `${classes.get(first.classId)?.name || 'Turma'} está em duas aulas no mesmo horário.`);
      }
      if (first.roomId === second.roomId) {
        pushConflict('room_overlap', [first.id, second.id], `${rooms.get(first.roomId)?.name || 'Sala'} está ocupada por duas turmas.`);
      }
    }
  }

  for (const teacher of data.teachers) {
    for (let day = 0; day < 5; day += 1) {
      const periods = data.lessons.filter(item => item.teacherId === teacher.id && item.day === day).map(item => item.period).sort((a, b) => a - b);
      let consecutive = 1;
      for (let index = 1; index < periods.length; index += 1) {
        consecutive = periods[index] === periods[index - 1] + 1 ? consecutive + 1 : 1;
        if (consecutive >= 4) {
          warnings.push({
            code: 'teacher_consecutive',
            lessonIds: data.lessons.filter(item => item.teacherId === teacher.id && item.day === day).map(item => item.id),
            message: `${teacher.name} possui ${consecutive} aulas consecutivas na ${DAYS[day]}.`
          });
          break;
        }
      }
    }
  }

  return { conflicts, warnings, valid: conflicts.length === 0 };
}

function compatibleRoom(room, schoolClass, subject) {
  return room.capacity >= schoolClass.size && (!subject.requiredRoomType || room.type === subject.requiredRoomType);
}

function slotAvailable(schedule, lessonId, teacherId, classId, roomId, day, period, unavailability) {
  const occupied = schedule.some(item => item.id !== lessonId && item.day === day && item.period === period && (
    item.teacherId === teacherId || item.classId === classId || item.roomId === roomId
  ));
  if (occupied) return false;
  const probe = { teacherId, roomId, day, period };
  return !unavailability.some(item => overlapsUnavailability(probe, item));
}

function distanceScore(original, candidate, strategy) {
  const dayDistance = Math.abs(original.day - candidate.day);
  const periodDistance = Math.abs(original.period - candidate.period);
  const roomChanged = original.roomId !== candidate.roomId ? 1 : 0;
  if (strategy === 'rooms') return roomChanged * 2 + dayDistance * 8 + periodDistance * 4;
  if (strategy === 'compact') return dayDistance * 4 + periodDistance * 3 + roomChanged * 2;
  return dayDistance * 12 + periodDistance * 6 + roomChanged;
}

function candidateSlots(data, schedule, lesson, strategy) {
  const classMap = byId(data.classes);
  const subjectMap = byId(data.subjects);
  const schoolClass = classMap.get(lesson.classId);
  const subject = subjectMap.get(lesson.subjectId);
  if (!schoolClass || !subject) return [];
  const candidates = [];
  for (let day = 0; day < 5; day += 1) {
    for (let period = 0; period < 5; period += 1) {
      for (const room of data.rooms) {
        if (!compatibleRoom(room, schoolClass, subject)) continue;
        if (!slotAvailable(schedule, lesson.id, lesson.teacherId, lesson.classId, room.id, day, period, data.unavailability)) continue;
        const candidate = { day, period, roomId: room.id, teacherId: lesson.teacherId };
        candidates.push({ ...candidate, score: distanceScore(lesson, candidate, strategy) });
      }
    }
  }
  return candidates.sort((a, b) => a.score - b.score);
}

export function generateScenarios(data) {
  const validation = validateSchedule(data);
  const impactedIds = new Set(validation.conflicts.flatMap(item => item.lessonIds));
  const impacted = data.lessons.filter(item => impactedIds.has(item.id) && !item.locked);
  const strategies = [
    { id: 'minimum', name: 'Menor impacto', description: 'Prioriza o menor número de mudanças de dia, horário e sala.' },
    { id: 'rooms', name: 'Melhor uso das salas', description: 'Prioriza realocações de sala antes de movimentar horários.' },
    { id: 'compact', name: 'Grade compacta', description: 'Procura horários próximos para reduzir dispersão.' }
  ];

  return strategies.map(strategy => {
    const schedule = data.lessons.map(item => ({ ...item }));
    const changes = [];
    const unresolved = [];

    for (const lesson of impacted) {
      const current = schedule.find(item => item.id === lesson.id);
      const candidates = candidateSlots(data, schedule, current, strategy.id);
      const selected = candidates[0];
      if (!selected) {
        unresolved.push(lesson.id);
        continue;
      }
      const from = { day: current.day, period: current.period, roomId: current.roomId, teacherId: current.teacherId };
      current.day = selected.day;
      current.period = selected.period;
      current.roomId = selected.roomId;
      changes.push({ lessonId: lesson.id, from, to: { day: current.day, period: current.period, roomId: current.roomId, teacherId: current.teacherId } });
    }

    const result = validateSchedule({ ...data, lessons: schedule });
    const changeCost = changes.reduce((total, item) => total
      + Math.abs(item.from.day - item.to.day) * 5
      + Math.abs(item.from.period - item.to.period) * 2
      + (item.from.roomId !== item.to.roomId ? 1 : 0), 0);
    const score = Math.max(0, 100 - result.conflicts.length * 20 - result.warnings.length * 3 - unresolved.length * 15 - changeCost);
    return {
      id: strategy.id,
      name: strategy.name,
      description: strategy.description,
      changes,
      unresolved,
      conflicts: result.conflicts,
      warnings: result.warnings,
      score
    };
  });
}

export function describeChange(change, data) {
  const lesson = data.lessons.find(item => item.id === change.lessonId);
  const subject = data.subjects.find(item => item.id === lesson?.subjectId)?.name || 'Aula';
  const schoolClass = data.classes.find(item => item.id === lesson?.classId)?.name || 'Turma';
  const oldRoom = data.rooms.find(item => item.id === change.from.roomId)?.name || 'Sala';
  const newRoom = data.rooms.find(item => item.id === change.to.roomId)?.name || 'Sala';
  return `${subject} · ${schoolClass}: ${DAYS[change.from.day]} ${PERIODS[change.from.period]} (${oldRoom}) → ${DAYS[change.to.day]} ${PERIODS[change.to.period]} (${newRoom})`;
}

export { DAYS, PERIODS };
