export interface SampleScenario {
  id: string;
  title: string;
  subtitle: string;
  filename: string;
  content: string;
}

export const SAMPLE_SCENARIOS: SampleScenario[] = [
  {
    id: 'alpine-avoidance-goal',
    title: 'Airliner Avoidance (Goal Reached)',
    subtitle: '2 airliners over Northern Italy executing heading + altitude avoidance and reaching their goals',
    filename: 'airliner_avoidance_goal.scn',
    content: `00:00:00.00> DT 1.0
00:00:00.00> ASAS OFF
00:00:00.00> PAN 45.80 9.60
00:00:00.00> ZOOM 0.9
00:00:00.00> CRE ITA101 A320 45.6800 9.4400 43 24000 320
00:00:00.00> ADDWPT ITA101 45.9200,9.7600 24000
00:00:00.00> VS ITA101 0
00:00:00.00> LNAV ITA101 ON
00:00:00.00> CRE DLH204 B738 45.9200 9.4400 137 24000 320
00:00:00.00> ADDWPT DLH204 45.6800,9.7600 24000
00:00:00.00> VS DLH204 0
00:00:00.00> LNAV DLH204 ON
00:00:50.00> HDG ITA101 75
00:00:50.00> ALT ITA101 26000 1800
00:00:50.00> HDG DLH204 165
00:00:50.00> ALT DLH204 22000 1800
00:01:45.00> LNAV ITA101 ON
00:01:45.00> ALT ITA101 24000 1500
00:01:45.00> LNAV DLH204 ON
00:01:45.00> ALT DLH204 24000 1500
00:03:55.00> HOLD
`,
  },
  {
    id: 'airliner-collision',
    title: 'Airliner Crossing Collision',
    subtitle: '2 airliners banking into a 90° crossing while climbing/descending to FL240 — triggers collision alert',
    filename: 'airliner_crossing_collision.scn',
    content: `00:00:00.00> DT 1.0
00:00:00.00> ASAS OFF
00:00:00.00> PAN 45.80 9.60
00:00:00.00> ZOOM 0.9
00:00:00.00> CRE ITA901 A320 45.7300 9.5000 20 22800 320
00:00:00.00> ADDWPT ITA901 45.8700,9.7000 24000
00:00:00.00> ALT ITA901 24000 1400
00:00:00.00> LNAV ITA901 ON
00:00:00.00> CRE DLH902 B738 45.8700 9.5000 160 25200 320
00:00:00.00> ADDWPT DLH902 45.7300,9.7000 24000
00:00:00.00> ALT DLH902 24000 1400
00:00:00.00> LNAV DLH902 ON
00:02:00.00> HOLD
`,
  },
  {
    id: 'uav-collision',
    title: 'UAV Crossing Collision',
    subtitle: '2 fixed-wing UAVs banking into a 90° crossing at 1,400 ft — triggers U-Space mid-air collision alert',
    filename: 'uav_crossing_collision.scn',
    content: `00:00:00.00> DT 0.5
00:00:00.00> ASAS OFF
00:00:00.00> PAN 45.48 9.20
00:00:00.00> ZOOM 0.9
00:00:00.00> CRE UAV01 FWUAV 45.4710 9.1870 20 1200 55
00:00:00.00> ADDWPT UAV01 45.4890,9.2130 1400
00:00:00.00> ALT UAV01 1400 350
00:00:00.00> LNAV UAV01 ON
00:00:00.00> CRE UAV02 FWUAV 45.4890 9.1870 160 1600 55
00:00:00.00> ADDWPT UAV02 45.4710,9.2130 1400
00:00:00.00> ALT UAV02 1400 350
00:00:00.00> LNAV UAV02 ON
00:01:30.00> HOLD
`,
  },
];
