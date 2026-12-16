import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;

/**
 * Okey & 101 Tas Dagitici ve El Analiz Motoru (Java)
 * Render veya CLI uzerinden JSON cikti uretebilir.
 */
public class Okey101Engine {

    public static class Tas {
        public final String renk; // kirmizi, sari, mavi, siyah
        public final int sayi;    // 1..13
        public final boolean sahteOkey;

        public Tas(String renk, int sayi, boolean sahteOkey) {
            this.renk = renk;
            this.sayi = sayi;
            this.sahteOkey = sahteOkey;
        }

        public String toJson() {
            return String.format(
                "{\"renk\":\"%s\",\"sayi\":%d,\"sahteOkey\":%b}",
                renk, sayi, sahteOkey
            );
        }
    }

    public static List<Tas> yeniDesteOlustur(String mod) {
        String[] renkler = {"kirmizi", "sari", "mavi", "siyah"};
        int desteler = "101".equalsIgnoreCase(mod) ? 2 : 1;
        List<Tas> deste = new ArrayList<>();

        for (int d = 0; d < desteler; d++) {
            for (String renk : renkler) {
                for (int sayi = 1; sayi <= 13; sayi++) {
                    deste.add(new Tas(renk, sayi, false));
                }
            }
            deste.add(new Tas("ozel", 0, true));
        }

        Collections.shuffle(deste, new Random());
        return deste;
    }

    public static void main(String[] args) {
        String mod = args.length > 0 ? args[0] : "101";
        List<Tas> deste = yeniDesteOlustur(mod);
        int baslangicTas = "101".equalsIgnoreCase(mod) ? 21 : 14;

        StringBuilder sb = new StringBuilder();
        sb.append("{\"ok\":true,\"motor\":\"Java-Okey101Engine\",\"mod\":\"");
        sb.append(mod).append("\",\"toplamTas\":").append(deste.size());
        sb.append(",\"elTasSayisi\":").append(baslangicTas);
        sb.append(",\"ornekEl\":[");

        int limit = Math.min(baslangicTas, deste.size());
        for (int i = 0; i < limit; i++) {
            if (i > 0) sb.append(",");
            sb.append(deste.get(i).toJson());
        }
        sb.append("]}");
        System.out.println(sb.toString());
    }
}
