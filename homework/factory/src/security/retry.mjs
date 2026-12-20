import { ensure } from '../verification/gates.mjs';

// Єдине представлення дефекту G5 для журналу, експорту та повторної спроби.
// Не серіалізуємо вхідний об'єкт, його поля можуть містити приватні деталі.
export function retryFeedback({gate, detail}) {
  ensure(['G2','G3','G4','G5','G6','G7'].includes(gate),'BLOCKED · невідомий етап відгуку.');
  return { gate, detail: gate === 'G5'
    ? 'Перевір усі граничні умови погоджених вимог.' : detail };
}
