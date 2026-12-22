# Leave days follow the Employment Act minimums

Status: accepted, 2026-12-22.

The demo company needs a believable policy, and Malaysia's Employment Act 1955 sets a floor that people there will recognise. The figures come from sections 60E and 60F, in the [copy published by the Department of Labour](https://jtksm.mohr.gov.my/sites/default/files/2023-11/Akta%20Kerja%201955%20(Akta%20265).pdf).

| Service | Annual leave | Sick leave |
| --- | --- | --- |
| Under 2 years | 8 days | 14 days |
| 2 to under 5 years | 12 days | 18 days |
| 5 years or more | 16 days | 22 days |

## Decisions

- **A calendar year's days are available from 1 January**, using the length of service reached by 31 December. Someone who passes two years in June has 12 days for that whole year. This is simpler than the Act's twelve-month periods.
- **In the first calendar year, annual leave is in proportion to completed months**, and half a day or more counts as a whole day, as in section 60E. Sick leave isn't reduced.
- **Unused days don't carry over.**
- **Working days are Monday to Friday.** The server counts them. Callers never send a number of days.
- **A request stays inside one calendar year**, so it always comes out of one balance.
- **Annual leave can't start in the past**, by Malaysia's date. Sick leave can.

## Not covered

- **Public holidays.** A holiday inside a leave period is counted as a leave day. Section 60D gives the employee another day in its place, so a real product must handle this.
- Weekends other than Saturday and Sunday, which some states have.
- Half days, hospitalisation leave (60 days a year under section 60F), maternity and paternity leave.
- Medical certificates, and losing annual leave through absence.
