package ch.duartesantos.opengym.band;

import static org.junit.Assert.*;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.*;
import org.junit.Test;

public class BandSessionTest {
    static final byte[] KEY = hex("00112233445566778899aabbccddeeff"), OTHER = hex("ffeeddccbbaa99887766554433221100");
    static final String PKG = "ch.duartesantos.opengym.bandspike";

    static byte[] hex(String s) {
        byte[] b = new byte[s.length() / 2];
        for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(s.substring(2 * i, 2 * i + 2), 16);
        return b;
    }
    static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x)); return s.toString(); }
    static byte[] app(int size) { byte[] b = new byte[size]; new Random(1).nextBytes(b); return b; }

    static BandSession session(FakeBand f) throws IOException {
        return new BandSession(f.phone.getInputStream(), f.phone.getOutputStream(), f.phone, x -> { }, 1500);
    }

    interface Setup { void on(FakeBand f); }
    static FakeBand install(Setup setup, byte[] rpk) throws IOException {
        FakeBand f = new FakeBand(KEY);
        setup.on(f);
        List<Integer> progress = new ArrayList<>();
        try (BandSession s = session(f)) {
            s.open(Arrays.asList(OTHER, KEY), "openGym");
            s.install(PKG, 1, rpk, progress::add);
        }
        assertEquals(100, (int) progress.get(progress.size() - 1));
        return f;
    }
    static String failure(Setup setup) {
        return assertThrows(IOException.class, () -> install(setup, app(5000))).getMessage();
    }

    // Expected values produced with Node's crypto module, not with this code.
    @Test public void cryptoMatchesAnIndependentImplementation() throws Exception {
        byte[] key = hex("000102030405060708090a0b0c0d0e0f"), pn = new byte[16], bn = new byte[16];
        Arrays.fill(pn, (byte) 0x10); Arrays.fill(bn, (byte) 0x2a);
        assertEquals("2dcba26de3f747f73372570b54ddcd4bf7c144335e924ba8da7b86345d230b45246fc2c9844112e5d627b520d61f0d512a5c423ae788b939e30a9958dc72d68c",
            hex(BandCrypto.hkdf64(key, pn, bn)));
        byte[] nonce = hex("a1b2c3d40000000000000000"), plain = new byte[40];
        for (int i = 0; i < 40; i++) plain[i] = (byte) i;
        assertEquals("aab399f85c5729b6d8", hex(BandCrypto.ccm(key, nonce, Arrays.copyOf(plain, 5))));
        assertEquals("aab399f85c0f36510e1a2255b216e1d8b0ebfd54", hex(BandCrypto.ccm(key, nonce, Arrays.copyOf(plain, 16))));
        assertEquals("aab399f85c0f36510e1a2255b216e1d8b8c4ee1a0cad0e1f8d9063afcca60c6321dff516ada141e59f5d6ee3", hex(BandCrypto.ccm(key, nonce, plain)));
        byte[] check = "123456789".getBytes(StandardCharsets.US_ASCII);
        assertEquals(0xBB3D, BandCrypto.crc16(check, 0, check.length));
    }

    @Test public void installsTheExactBytesPickingTheRightKey() throws Exception {
        byte[] rpk = app(12_104);
        assertArrayEquals(rpk, install(f -> { }, rpk).installed);
    }
    @Test public void survivesLostAcksDamageAndUnrelatedTraffic() throws Exception {
        byte[] rpk = app(3000);
        assertArrayEquals(rpk, install(f -> f.dropFirstAck = true, rpk).installed);
        assertArrayEquals(rpk, install(f -> f.corruptFirstReply = true, rpk).installed);
        assertArrayEquals(rpk, install(f -> f.chatter = true, rpk).installed);
    }
    @Test public void resumesWhereTheBandAsks() throws Exception {
        byte[] rpk = app(5000);
        assertArrayEquals(Arrays.copyOfRange(rpk, 2000, 5000), install(f -> f.resumeFrom = 2000, rpk).installed);
    }
    @Test public void sequenceNumbersWrap() throws Exception {
        byte[] rpk = app(200_000);
        FakeBand f = install(x -> { }, rpk);
        assertTrue(f.dataFrames > 256);
        assertArrayEquals(rpk, f.installed);
    }
    @Test public void aWrongKeyStopsBeforeAnythingIsConfirmed() throws Exception {
        FakeBand f = new FakeBand(KEY);
        try (BandSession s = session(f)) {
            assertThrows(IOException.class, () -> s.open(Collections.singletonList(OTHER), "openGym"));
        }
        assertEquals(Collections.singletonList("1/26"), f.requests);
    }
    @Test public void neverReportsSuccessTheBandDoesNotConfirm() {
        assertTrue(failure(f -> f.refuseInstall = true).contains("(4)"));
        assertTrue(failure(f -> f.hangUpDuringInstall = true).contains("Connection lost"));
    }

    @Test public void aContestedChannelIsRetriedAndACutTransferResent() throws Exception {
        byte[] rpk = app(5000);
        FakeBand cut = new FakeBand(KEY), good = new FakeBand(KEY);
        cut.hangUpDuringInstall = true;
        int[] calls = {0};
        BandInstaller.run(() -> {
            switch (calls[0]++) {
                case 1: return session(cut);
                case 3: return session(good);
                default: throw new IOException("busy");
            }
        }, Collections.singletonList(KEY), PKG, 1, rpk, x -> { }, p -> { });
        assertEquals(4, calls[0]);
        assertArrayEquals(rpk, good.installed);
    }
    @Test public void aPackageTheBandThrowsAwayIsSentAgainButNotForever() throws Exception {
        byte[] rpk = app(5000);
        FakeBand f = new FakeBand(KEY);
        f.throwAway = 1;
        List<BandSession> open = new ArrayList<>();
        BandInstaller.Connector fresh = () -> {   // each connection is a new link to a band in the same state
            FakeBand g = open.isEmpty() ? f : new FakeBand(KEY);
            BandSession s = session(g);
            open.add(s);
            return s;
        };
        BandInstaller.run(fresh, Collections.singletonList(KEY), PKG, 1, rpk, x -> { }, p -> { });
        assertEquals(2, open.size());
        int[] calls = {0};
        IOException e = assertThrows(BandException.class, () -> BandInstaller.run(() -> {
            calls[0]++;
            FakeBand g = new FakeBand(KEY);
            g.forgetInstall = true;
            return session(g);
        }, Collections.singletonList(KEY), PKG, 1, rpk, x -> { }, p -> { }));
        assertTrue(e.getMessage().contains("did not install"));
        assertEquals(3, calls[0]);
    }
    @Test public void aBandStillBusyWithTheCutTransferIsGivenTime() throws Exception {
        long rest = BandInstaller.REST;
        BandInstaller.REST = 10;
        try {
            byte[] rpk = app(5000);
            FakeBand cut = new FakeBand(KEY), busy = new FakeBand(KEY), good = new FakeBand(KEY);
            cut.hangUpDuringInstall = true;
            busy.refuseInstall = true;
            Iterator<FakeBand> next = Arrays.asList(cut, busy, good).iterator();
            BandInstaller.run(() -> session(next.next()), Collections.singletonList(KEY), PKG, 1, rpk, x -> { }, p -> { });
            assertArrayEquals(rpk, good.installed);
        } finally { BandInstaller.REST = rest; }
    }
    @Test public void anInstallThatLandedBeforeTheCutIsNotSentAgain() throws Exception {
        FakeBand f = new FakeBand(KEY);
        f.pkg = PKG; f.version = 1; f.installed = app(10);
        BandInstaller.run(() -> session(f), Collections.singletonList(KEY), PKG, 1, app(5000), x -> { }, p -> { });
        assertFalse(f.requests.contains("20/1"));
    }
    @Test public void aRefusalIsNotRetriedAndABusyChannelGivesUp() throws Exception {
        FakeBand f = new FakeBand(KEY);
        f.refuseInstall = true;
        int[] calls = {0};
        assertThrows(IOException.class, () -> BandInstaller.run(() -> { calls[0]++; return session(f); },
            Collections.singletonList(KEY), PKG, 1, app(5000), x -> { }, p -> { }));
        assertEquals(1, calls[0]);
        calls[0] = 0;
        assertThrows(IOException.class, () -> BandInstaller.run(() -> { calls[0]++; throw new IOException("busy"); },
            Collections.singletonList(KEY), PKG, 1, app(10), x -> { }, p -> { }));
        assertEquals(BandInstaller.TRIES, calls[0]);
    }

    static FakeBand withApp(String... queued) throws IOException {
        FakeBand f = new FakeBand(KEY);
        f.pkg = PKG; f.version = 1; f.installed = app(10);
        f.outbox.addAll(Arrays.asList(queued));
        return f;
    }
    static boolean talk(BandInstaller.Connector c, BandTalk.Launch launch, List<String> got) throws IOException {
        return BandTalk.run(c, Collections.singletonList(KEY), PKG, launch, new BandTalk.Side() {
            public String hello() { return "hello"; }
            public BandTalk.Reply heard(String t) { got.add(t); return new BandTalk.Reply("ack:" + t, t.equals("last")); }
        }, x -> { }, 300, 2500, 1500);
    }
    @Test public void aShortTalkCollectsAndAcknowledgesTheQueue() throws Exception {
        FakeBand f = withApp("a", "b", "last");
        f.asksStatus = true;
        List<String> got = new ArrayList<>();
        assertTrue(talk(() -> session(f), BandTalk.Launch.NEVER, got));
        assertEquals(Arrays.asList("a", "b", "last"), got);
        assertTrue(f.outbox.isEmpty());
        assertFalse(f.requests.contains("20/4"));
        assertEquals("status=2", f.requests.get(f.requests.size() - 1));
    }
    @Test public void aTalkCutHalfwayGoesOnWithWhatIsLeft() throws Exception {
        FakeBand f = withApp("a", "b", "last");
        f.hangUpAfterAcks = 1;
        FakeBand again = withApp("b", "last");
        int[] calls = {0};
        List<String> got = new ArrayList<>();
        assertTrue(talk(() -> session(calls[0]++ == 0 ? f : again), BandTalk.Launch.NEVER, got));
        assertEquals(Arrays.asList("b", "last"), f.outbox);
        assertTrue(again.outbox.isEmpty());
        assertEquals("last", got.get(got.size() - 1));
    }
    @Test public void aClosedMiniAppIsOpenedOnlyWhenAsked() throws Exception {
        FakeBand shut = withApp("last");
        shut.closedApp = true;
        List<String> got = new ArrayList<>();
        assertFalse(talk(() -> session(shut), BandTalk.Launch.NEVER, got));
        assertTrue(got.isEmpty());
        FakeBand other = withApp("last");
        other.closedApp = true;
        assertTrue(talk(() -> session(other), BandTalk.Launch.IF_SILENT, got));
        assertEquals(Collections.singletonList("last"), got);
    }
    @Test public void aMiniAppThatTakesAWhileToOpenIsWaitedFor() throws Exception {
        FakeBand f = withApp("last");
        f.closedApp = true;
        f.opensInMs = 1600;
        List<String> got = new ArrayList<>();
        assertTrue(talk(() -> session(f), BandTalk.Launch.ALWAYS, got));
        assertEquals("last", got.get(0));
        assertEquals(1, Collections.frequency(f.requests, "20/4"));
    }
    @Test public void aBandWithoutTheMiniAppSaysSoAndABusyOneGivesUp() throws Exception {
        FakeBand empty = new FakeBand(KEY);
        assertEquals("missing", assertThrows(BandException.class, () -> talk(() -> session(empty), BandTalk.Launch.NEVER, new ArrayList<>())).code);
        assertEquals("busy", assertThrows(BandException.class, () -> talk(() -> { throw new IOException("busy"); }, BandTalk.Launch.NEVER, new ArrayList<>())).code);
    }

    @Test public void aTimeSurvivesTheTripFromThePageWhateverItsSize() {
        assertEquals(1_798_756_900_123L, BandPace.ms(1_798_756_900_123L, 0));
        assertEquals(1_798_756_900_123L, BandPace.ms(1_798_756_900_123.0, 0));
        assertEquals(60_000, BandPace.ms(60_000, 0));
        assertEquals(7, BandPace.ms(null, 7));
    }
    @Test public void theRestNoticeIsPreparedJustBeforeItIsDue() {
        BandPace p = new BandPace();
        p.plan(40_000, "r1", 190_000, false, 100_000);
        p.ended(true, 100_000);
        assertEquals(140_000, p.due(100_000));
        p.ended(true, 160_000);
        assertEquals(190_000 - BandPace.LEAD, p.due(160_000));
        assertEquals(-1, p.untilOver(160_000));
        assertEquals(1500, p.untilOver(188_500));
        assertEquals(0, p.untilOver(191_000));
        p.ended(false, 191_000);
        assertEquals(191_000 + BandPace.RETRY, p.due(191_000));   // missed: again at once
        p.started();
        p.overDelivered("r1");
        p.ended(true, 194_000);
        assertEquals(234_000, p.due(194_000));
        assertEquals(-1, p.untilOver(194_000));
        p.plan(40_000, "r2", 200_000, false, 195_000);            // the next rest counts again
        assertEquals(0, p.untilOver(200_000));
        assertEquals(-1, p.untilOver(200_000 + BandPace.GIVE_UP));
    }
    @Test public void changesGoAtOnceAndAMissingBandIsNotHammered() {
        BandPace p = new BandPace();
        p.plan(60_000, null, 0, false, 100_000);
        p.ended(true, 100_000);
        p.plan(60_000, null, 0, true, 110_000);
        assertEquals(110_000, p.due(110_000));
        p.started();
        p.ended(false, 112_000);
        assertEquals(114_000, p.due(112_000));
        for (int i = 0; i < 6; i++) { p.started(); p.ended(false, 200_000); }
        assertEquals(440_000, p.due(200_000));
    }

    @Test public void findsKeysInLogsNewestFirst() throws Exception {
        String a = hex(OTHER), b = hex(KEY);
        String log = "x {\"beaconKey\":\"" + "ab".repeat(16) + "\",\"encryptKey\":\"" + a + "\"}\n"
            + "y {\\\"encryptKey\\\":\\\"" + b.toUpperCase() + "\\\"}\nz encrypt_key = " + b + "\n"
            + "encryptKey: " + "c".repeat(40) + "\n";
        List<byte[]> plain = MiFitnessLog.keys(new ByteArrayInputStream(log.getBytes(StandardCharsets.UTF_8)));
        assertEquals(2, plain.size());
        assertEquals(b, hex(plain.get(0)));
        assertEquals(a, hex(plain.get(1)));

        ByteArrayOutputStream zip = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(zip)) {
            for (String n : new String[]{"empty.log", "log/XiaomiFit.main.log"}) {
                z.putNextEntry(new ZipEntry(n));
                if (n.startsWith("log")) z.write(log.getBytes(StandardCharsets.UTF_8));
                z.closeEntry();
            }
        }
        assertEquals(b, hex(MiFitnessLog.keys(new ByteArrayInputStream(zip.toByteArray())).get(0)));
        assertTrue(MiFitnessLog.keys(new ByteArrayInputStream(new byte[0])).isEmpty());
    }
}
