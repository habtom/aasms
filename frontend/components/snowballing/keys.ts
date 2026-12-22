/** The query keys of the snowballing; every one starts with the study's. */
export const snowballingKey = (studyId: string) => ["snowballing", studyId];
export const candidatesKey = (studyId: string, roundId: string) => [
  ...snowballingKey(studyId),
  "candidates",
  roundId,
];
