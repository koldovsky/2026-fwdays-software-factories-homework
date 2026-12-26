// A complete ticket for tests. It is not a real task.
export const goodTicket = () => ({
  id: "ABC-1",
  owner: "Test Owner",
  version: 1,
  baseCommit: "0123456789abcdef0123456789abcdef01234567",
  beneficiary: "The person who sorts requests",
  visibleResult: "One request in the list for each message",
  unchanged: ["The port still comes from PORT"],
  allowedData: ["Invented messages"],
  forbiddenActions: ["Add a dependency"],
  publicExample: { input: "POST /messages", output: "201" },
  edgeCondition: "Repeated messages",
  criteria: [
    { id: "AC-1", text: "A message is stored", check: "npm test", expected: "exit code 0", responsible: "Test Owner" },
    { id: "AC-2", text: "Types are correct", check: "npm run typecheck", expected: "exit code 0", responsible: "Test Owner" },
  ],
  knownDefect: { description: "Stores a message twice", howToGetRefusal: "Run the drill" },
  limits: {
    attempts: 2, minutesPerAttempt: 15, minutesTotal: 30, usdPerAttempt: 2, usdTotal: 4,
    humanTakesOver: "After attempt 2",
  },
  acceptedChange: "One pull request with the verdict ACCEPTED",
  roles: { approvesPlan: "Test Owner", accepts: "Test Owner", releases: "Test Owner" },
  rollback: "Revert the pull request",
});
export const goodSpec = "# Spec\n\n- AC-1: a message is stored.\n- AC-2: types are correct.\n";
