import type { L } from './model';

export function stages(l: L) {
  return [
    [
      l('Active use', 'Consumo activo'),
      l(
        'Start with safety. Who could you call, and what help can you offer without making a promise you cannot keep?',
        'Empieza por la seguridad. ¿A quién llamarías y qué ayuda puedes ofrecer sin prometer demasiado?',
      ),
      '/tools/crisis',
    ],
    [
      l('Considering intervention', 'Considerar una intervención'),
      l(
        'Agree on a goal. Write down what you have observed and ask a professional how to approach the conversation.',
        'Acuerden una meta. Anota lo que observaste y consulta cómo abordar la conversación.',
      ),
      '/tools/find-professional',
    ],
    [
      l('Preparing for treatment', 'Preparar el tratamiento'),
      l(
        'Confirm transportation, costs and who will care for dependents. Choose a backup if plans change.',
        'Confirma transporte, gastos y el cuidado de dependientes. Elige un plan alternativo.',
      ),
      '/tools/treatment-plan',
    ],
    [
      l('In treatment', 'En tratamiento'),
      l(
        'Ask what contact is welcome. Bring one question to the program and plan time for yourself.',
        'Pregunta qué contacto se desea. Lleva una pregunta al programa y reserva tiempo para ti.',
      ),
      'question',
    ],
    [
      l('Preparing for discharge', 'Preparar el alta'),
      l(
        'Compare expectations about home, money, rides and support before the first night.',
        'Hablen sobre la casa, el dinero, los viajes y el apoyo antes de la primera noche.',
      ),
      'readiness',
    ],
    [
      l('Early recovery', 'Recuperación inicial'),
      l(
        'Ask before reminding. Pick one small agreement to try this week and a day to review it.',
        'Pide permiso antes de recordar algo. Prueben un acuerdo esta semana y elijan cuándo revisarlo.',
      ),
      'trial',
    ],
    [
      l('Long-term recovery', 'Recuperación a largo plazo'),
      l(
        'Make room for a relationship outside recovery. Plan a shared activity without an agenda.',
        'Deja espacio para la relación fuera de la recuperación. Planea una actividad sin agenda.',
      ),
      'repair',
    ],
    [
      l('Return to use', 'Vuelta al consumo'),
      l(
        'Check immediate safety first. Revisit the plan without blame and agree who will offer help.',
        'Primero confirma la seguridad. Revisa el plan sin culpar y decide quién ofrecerá ayuda.',
      ),
      '/tools/relapse-plan',
    ],
  ];
}
export const readiness = (l: L) => [
  l('We agree on household boundaries.', 'Acordamos los límites en casa.'),
  l('We know our financial limits.', 'Conocemos nuestros límites económicos.'),
  l('We know how to respond to an overdose.', 'Sabemos responder a una sobredosis.'),
  l('We can discuss concerns calmly.', 'Podemos hablar con calma.'),
  l('We have arranged transportation.', 'Organizamos el transporte.'),
  l('We have a plan for a return to use.', 'Hay un plan si vuelve el consumo.'),
  l('Each caregiver has support.', 'Cada cuidador tiene apoyo.'),
];
export const supportQuestions = (l: L) => [
  l('What helps me', 'Lo que me ayuda'),
  l('What feels controlling', 'Lo que me hace sentir bajo control'),
  l('When to check in', 'Cuándo preguntar cómo estoy'),
  l('What I prefer to discuss with a professional', 'Lo que prefiero hablar con un profesional'),
  l('How to acknowledge milestones', 'Cómo celebrar mis logros'),
  l('What I want you to understand', 'Lo que quiero que entiendas'),
];
export const repairs = (l: L) => [
  [
    l('Acknowledge hurt', 'Reconocer el daño'),
    l(
      'Name one action and its impact. Leave room for the other person to disagree.',
      'Nombra una acción y su efecto. Deja espacio para que la otra persona disienta.',
    ),
  ],
  [
    l('Apologize', 'Disculparse'),
    l(
      'Try “I did… It affected you by… Next time I will…” Leave forgiveness up to them.',
      'Prueba “Hice… Te afectó así… La próxima vez…” Deja que decidan si quieren perdonar.',
    ),
  ],
  [
    l('Rebuild trust', 'Recuperar confianza'),
    l(
      'Choose a small promise you can keep. When will you check back?',
      'Elige una promesa pequeña que puedas cumplir. ¿Cuándo la revisarás?',
    ),
  ],
  [
    l('Resentment', 'Resentimiento'),
    l(
      'Describe one unmet need and one limit that protects you now.',
      'Describe una necesidad y un límite que te protege ahora.',
    ),
  ],
  [
    l('Reconnect as siblings', 'Reconectar como hermanos'),
    l(
      'Recall something you enjoyed together. Offer one low-pressure invitation.',
      'Recuerda algo que disfrutaban. Propón una invitación sin presión.',
    ),
  ],
  [
    l('Parent teamwork', 'Cooperación entre padres'),
    l(
      'Write what you appreciate about each other. Choose one decision to make together.',
      'Escribe qué aprecias de la otra persona. Elijan una decisión compartida.',
    ),
  ],
  [
    l('Time together', 'Tiempo juntos'),
    l(
      'Choose a short activity. Agree to leave treatment and recovery out of the conversation.',
      'Elige una actividad breve. Acuerden evitar hablar del tratamiento y la recuperación.',
    ),
  ],
];
export const orientation = (l: L) =>
  [
    [
      0,
      l('Welcome', 'Bienvenida'),
      l(
        'Find our contact details. Agree on who will ask questions and learn when to expect replies.',
        'Busca nuestros datos. Acuerden quién hará preguntas y cuándo esperar respuestas.',
      ),
    ],
    [
      2,
      l('Understanding treatment', 'Entender el tratamiento'),
      l(
        'Ask what a typical day looks like. Write down what you can influence at home.',
        'Pregunta cómo es un día típico. Anota qué puedes cambiar en casa.',
      ),
    ],
    [
      4,
      l('Boundaries', 'Límites'),
      l(
        'Decide what you are willing to pay directly and rehearse saying no to cash.',
        'Decide qué pagarás directamente y practica decir no al efectivo.',
      ),
    ],
    [
      6,
      l('Family roles', 'Roles familiares'),
      l(
        'List responsibilities. Offer one task to someone who has capacity.',
        'Enumera tareas. Ofrece una a alguien disponible.',
      ),
    ],
    [
      13,
      l('A hard conversation', 'Una conversación difícil'),
      l(
        'Practice one request using an observation, a feeling and a specific ask.',
        'Practica una petición con una observación, una emoción y algo concreto.',
      ),
    ],
    [
      20,
      l('Preparing home', 'Preparar el hogar'),
      l(
        'Review home routines, overdose response and transport. Bring questions to the team.',
        'Revisa rutinas, respuesta a sobredosis y transporte. Lleva preguntas al equipo.',
      ),
    ],
    [
      27,
      l('Before discharge', 'Antes del alta'),
      l(
        'Complete your readiness reflection. Share only what you choose.',
        'Completa tu reflexión sobre el alta. Comparte solo lo que elijas.',
      ),
    ],
    [
      30,
      l('Continuing support', 'Apoyo continuo'),
      l(
        'Set a review date and plan a break for each caregiver.',
        'Fija una fecha de revisión y planea un descanso para cada cuidador.',
      ),
    ],
  ] as const;
export function comparison(values: string[]) {
  const counts = ['A', 'B', 'C'].map((k) => values.filter((v) => v === k).length);
  return { counts, agreed: values.length >= 2 && counts.includes(values.length) };
}
