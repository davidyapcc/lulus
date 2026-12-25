// The public holidays in each state, copied from the lists that the Cabinet Division of the Prime
// Minister's Department publishes around August for the year after:
//   2026  https://www.kabinet.gov.my/storage/2025/08/HKA-2026.pdf
//   2027  https://www.kabinet.gov.my/storage/2026/08/HKA_2027.pdf
// Days given in place of a holiday aren't on those lists, and aren't here: holidays.ts works them
// out. See docs/adr/0008-public-holidays.md before adding a year.
import { STATES, type State } from "./states.ts";

export interface ListedHoliday {
  readonly date: string;
  readonly name: string;
  readonly states: readonly State[];
}

const everywhere = (date: string, name: string): ListedHoliday => ({ date, name, states: STATES });
const only = (date: string, name: string, ...states: readonly State[]): ListedHoliday => ({
  date,
  name,
  states,
});
const except = (date: string, name: string, ...states: readonly State[]): ListedHoliday => ({
  date,
  name,
  states: STATES.filter((state) => !states.includes(state)),
});

// The states that keep these are the same in both years.
const newYear = (date: string) =>
  except(date, "New Year's Day", "Johor", "Kedah", "Kelantan", "Perlis", "Terengganu");
const israk = (date: string) =>
  only(date, "Israk and Mikraj", "Kedah", "Negeri Sembilan", "Perlis", "Terengganu");
const thaipusam = (date: string) =>
  only(
    date,
    "Thaipusam",
    "Johor",
    "Kuala Lumpur",
    "Negeri Sembilan",
    "Penang",
    "Perak",
    "Putrajaya",
    "Selangor",
  );
const nuzul = (date: string) =>
  except(date, "Nuzul Al-Quran", "Johor", "Kedah", "Melaka", "Negeri Sembilan", "Sabah", "Sarawak");
const secondQurban = (date: string) =>
  only(date, "Hari Raya Qurban, second day", "Kedah", "Kelantan", "Perlis", "Terengganu");

export const HOLIDAY_LISTS: Readonly<Record<number, readonly ListedHoliday[]>> = {
  2026: [
    newYear("2026-01-01"),
    only("2026-01-14", "Birthday of the Yang di-Pertuan Besar", "Negeri Sembilan"),
    israk("2026-01-17"),
    only("2026-02-01", "Federal Territory Day", "Kuala Lumpur", "Labuan", "Putrajaya"),
    thaipusam("2026-02-01"),
    everywhere("2026-02-17", "Chinese New Year"),
    everywhere("2026-02-18", "Chinese New Year, second day"),
    only("2026-02-19", "First day of Ramadan", "Johor", "Kedah"),
    only("2026-02-20", "Declaration of Independence Day", "Melaka"),
    only("2026-03-04", "Anniversary of the Sultan's Coronation", "Terengganu"),
    nuzul("2026-03-07"),
    // Not on the list. The Prime Minister declared it on 15 March 2026.
    everywhere("2026-03-20", "Extra holiday for Hari Raya Puasa"),
    everywhere("2026-03-21", "Hari Raya Puasa"),
    everywhere("2026-03-22", "Hari Raya Puasa, second day"),
    only("2026-03-23", "Birthday of the Sultan of Johor", "Johor"),
    only("2026-03-23", "Hari Raya Puasa, third day", "Melaka"),
    only("2026-03-30", "Birthday of the Governor of Sabah", "Sabah"),
    only("2026-04-03", "Good Friday", "Sabah", "Sarawak"),
    only("2026-04-26", "Birthday of the Sultan of Terengganu", "Terengganu"),
    everywhere("2026-05-01", "Workers' Day"),
    only("2026-05-17", "Birthday of the Raja of Perlis", "Perlis"),
    only("2026-05-22", "Hol Day of Sultan Ahmad Shah", "Pahang"),
    only("2026-05-26", "Arafah Day", "Kelantan", "Terengganu"),
    everywhere("2026-05-27", "Hari Raya Qurban"),
    secondQurban("2026-05-28"),
    only("2026-05-30", "Harvest Festival", "Labuan", "Sabah"),
    only("2026-05-31", "Harvest Festival, second day", "Labuan", "Sabah"),
    everywhere("2026-05-31", "Wesak Day"),
    everywhere("2026-06-01", "Birthday of the Yang di-Pertuan Agong"),
    only("2026-06-01", "Gawai Dayak", "Sarawak"),
    only("2026-06-02", "Gawai Dayak, second day", "Sarawak"),
    everywhere("2026-06-17", "Awal Muharram"),
    only("2026-06-21", "Birthday of the Sultan of Kedah", "Kedah"),
    only("2026-07-07", "George Town World Heritage Day", "Penang"),
    only("2026-07-11", "Birthday of the Governor of Penang", "Penang"),
    only("2026-07-21", "Hol Day of Sultan Iskandar", "Johor"),
    only("2026-07-22", "Sarawak Independence Day", "Sarawak"),
    only("2026-07-31", "Birthday of the Sultan of Pahang", "Pahang"),
    only("2026-08-24", "Birthday of the Governor of Melaka", "Melaka"),
    everywhere("2026-08-25", "Prophet Muhammad's Birthday"),
    everywhere("2026-08-31", "National Day"),
    everywhere("2026-09-16", "Malaysia Day"),
    only("2026-09-29", "Birthday of the Sultan of Kelantan", "Kelantan"),
    only("2026-09-30", "Birthday of the Sultan of Kelantan, second day", "Kelantan"),
    only("2026-10-10", "Birthday of the Governor of Sarawak", "Sarawak"),
    // Not on the list. Selangor declared it for 2026 only.
    only("2026-10-25", "Silver Jubilee of the Sultan of Selangor", "Selangor"),
    only("2026-11-06", "Birthday of the Sultan of Perak", "Perak"),
    except("2026-11-08", "Deepavali", "Sarawak"),
    only("2026-12-11", "Birthday of the Sultan of Selangor", "Selangor"),
    only("2026-12-24", "Christmas Eve", "Sabah"),
    everywhere("2026-12-25", "Christmas Day"),
  ],
  2027: [
    newYear("2027-01-01"),
    israk("2027-01-06"),
    only("2027-01-14", "Birthday of the Yang di-Pertuan Besar", "Negeri Sembilan"),
    thaipusam("2027-01-22"),
    only("2027-02-01", "Federal Territory Day", "Kuala Lumpur", "Labuan", "Putrajaya"),
    everywhere("2027-02-06", "Chinese New Year"),
    everywhere("2027-02-07", "Chinese New Year, second day"),
    only("2027-02-08", "First day of Ramadan", "Johor", "Kedah"),
    only("2027-02-20", "Declaration of Independence Day", "Melaka"),
    nuzul("2027-02-24"),
    only("2027-03-04", "Anniversary of the Sultan's Coronation", "Terengganu"),
    everywhere("2027-03-10", "Hari Raya Puasa"),
    everywhere("2027-03-11", "Hari Raya Puasa, second day"),
    only("2027-03-12", "Hari Raya Puasa, third day", "Melaka"),
    only("2027-03-23", "Birthday of the Sultan of Johor", "Johor"),
    only("2027-03-26", "Good Friday", "Sabah", "Sarawak"),
    only("2027-03-30", "Birthday of the Governor of Sabah", "Sabah"),
    only("2027-04-26", "Birthday of the Sultan of Terengganu", "Terengganu"),
    everywhere("2027-05-01", "Workers' Day"),
    only("2027-05-16", "Arafah Day", "Kelantan", "Terengganu"),
    everywhere("2027-05-17", "Hari Raya Qurban"),
    only("2027-05-17", "Birthday of the Raja of Perlis", "Perlis"),
    secondQurban("2027-05-18"),
    everywhere("2027-05-20", "Wesak Day"),
    only("2027-05-22", "Hol Day of Sultan Ahmad Shah", "Pahang"),
    only("2027-05-30", "Harvest Festival", "Labuan", "Sabah"),
    only("2027-05-31", "Harvest Festival, second day", "Labuan", "Sabah"),
    only("2027-06-01", "Gawai Dayak", "Sarawak"),
    only("2027-06-02", "Gawai Dayak, second day", "Sarawak"),
    everywhere("2027-06-06", "Awal Muharram"),
    everywhere("2027-06-07", "Birthday of the Yang di-Pertuan Agong"),
    only("2027-06-20", "Birthday of the Sultan of Kedah", "Kedah"),
    only("2027-07-07", "George Town World Heritage Day", "Penang"),
    only("2027-07-10", "Birthday of the Governor of Penang", "Penang"),
    only("2027-07-11", "Hol Day of Sultan Iskandar", "Johor"),
    only("2027-07-22", "Sarawak Independence Day", "Sarawak"),
    only("2027-07-30", "Birthday of the Sultan of Pahang", "Pahang"),
    everywhere("2027-08-15", "Prophet Muhammad's Birthday"),
    only("2027-08-24", "Birthday of the Governor of Melaka", "Melaka"),
    everywhere("2027-08-31", "National Day"),
    everywhere("2027-09-16", "Malaysia Day"),
    only("2027-09-29", "Birthday of the Sultan of Kelantan", "Kelantan"),
    only("2027-09-30", "Birthday of the Sultan of Kelantan, second day", "Kelantan"),
    only("2027-10-09", "Birthday of the Governor of Sarawak", "Sarawak"),
    except("2027-10-28", "Deepavali", "Sarawak"),
    only("2027-11-05", "Birthday of the Sultan of Perak", "Perak"),
    only("2027-12-11", "Birthday of the Sultan of Selangor", "Selangor"),
    only("2027-12-24", "Christmas Eve", "Sabah"),
    everywhere("2027-12-25", "Christmas Day"),
    israk("2027-12-26"),
  ],
};
