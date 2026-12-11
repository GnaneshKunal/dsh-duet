const DAY_PLURAL: Record<string, string> = { mon: 'Mondays', tue: 'Tuesdays', wed: 'Wednesdays', thu: 'Thursdays', fri: 'Fridays', sat: 'Saturdays', sun: 'Sundays' }

/** "weekdays", "daily" or "mon,thu" as the page says it: "Weekdays", "Every day", "Mondays, Thursdays". */
export const daysLabel = (days: string | undefined) => (days === undefined || days === 'weekdays' ? 'Weekdays' : days === 'daily' ? 'Every day'
  : days.split(/[\s,]+/).filter(Boolean).map(day => DAY_PLURAL[day.slice(0, 3)] ?? day).join(', '))
