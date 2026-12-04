// Build-time only. Rasterize original placeholder illustrations and crop the forest portraits.
import java.awt.*;
import java.awt.geom.*;
import java.awt.image.BufferedImage;
import java.nio.file.*;
import javax.imageio.ImageIO;

class TextbookArtwork {
    final Graphics2D g;
    final Color ink = new Color(0x344957), leaf = new Color(0x428961), sun = new Color(0xeaa444);
    final Color water = new Color(0x69b6cb), wood = new Color(0xb77a54), rose = new Color(0xe68472);
    final Color cream = new Color(0xfff4d1);

    TextbookArtwork(Graphics2D graphics) {
        g = graphics;
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        g.setStroke(new BasicStroke(4, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
    }

    void fill(Shape shape, Color color) {
        g.setColor(color);
        g.fill(shape);
        g.setColor(ink);
        g.draw(shape);
    }

    void oval(Color c, int x, int y, int w, int h) { fill(new Ellipse2D.Double(x,y,w,h), c); }
    void box(Color c, int x, int y, int w, int h) { fill(new RoundRectangle2D.Double(x,y,w,h,8,8), c); }
    void line(int x1, int y1, int x2, int y2) { g.setColor(ink); g.drawLine(x1,y1,x2,y2); }
    void polygon(Color c, int... points) {
        Polygon p = new Polygon();
        for (int i = 0; i < points.length; i += 2) p.addPoint(points[i], points[i+1]);
        fill(p,c);
    }

    void draw(String word) {
        g.setColor(new Color(0xf6f5e7));
        g.fillRoundRect(0, 0, 240, 168, 24, 24);
        switch(word) {
            case "boat" -> {
                polygon(wood,37,100,201,100,174,128,65,128);
                line(118,32,118,99);
                polygon(cream,111,37,111,93,62,93);
                polygon(sun,126,46,126,93,165,93);
            }
            case "bridge" -> {
                box(water,24,109,192,21);
                box(wood,35,86,170,12);
                for (int x : new int[]{46,83,120,157,194}) line(x,61,x,86);
                box(wood,32,51,176,10);
                box(wood,50,98,13,31);
                box(wood,177,98,13,31);
            }
            case "bench" -> {
                box(wood,48,50,144,17);
                box(wood,48,69,144,13);
                box(sun,43,90,154,12);
                line(62,103,56,129);
                line(178,103,184,129);
            }
            case "pond" -> {
                oval(water,30,69,183,63);
                oval(leaf,63,82,45,14);
                oval(leaf,137,97,31,10);
                line(50,84,45,56);
                line(50,84,58,52);
            }
            case "road" -> {
                polygon(ink,102,34,130,34,204,140,42,140);
                g.setColor(cream);
                g.drawLine(117,44,118,58);
                g.drawLine(119,80,121,108);
            }
            case "hill" -> {
                fill(new Arc2D.Double(20,49,153,161,0,180,Arc2D.CHORD),leaf);
                fill(new Arc2D.Double(99,68,127,122,0,180,Arc2D.CHORD),new Color(0x95bd76));
            }
            case "bike" -> {
                oval(cream,29,80,48,48);
                oval(cream,161,80,48,48);
                polygon(water,53,104,81,66,113,104);
                line(113,104,164,65);
                line(163,56,186,104);
                line(163,56,180,51);
                line(76,61,95,61);
            }
            case "gate" -> {
                box(wood,39,39,18,95);
                box(wood,183,39,18,95);
                for (int x=58; x<181; x+=22) box(cream,x,55,19,66);
                line(60,111,181,65);
            }
            case "tree" -> {
                box(wood,107,72,26,63);
                oval(leaf,71,24,96,77);
                oval(leaf,55,55,64,46);
                oval(leaf,121,49,64,52);
            }
            case "house" -> {
                box(cream,66,73,108,64);
                polygon(rose,52,77,119,29,188,77);
                box(wood,125,93,25,43);
                box(water,78,89,30,22);
            }
            case "plum", "peach", "pear", "lemon" -> {
                if (word.equals("pear")) {
                    oval(leaf,101,45,40,48);
                    oval(leaf,82,68,76,66);
                } else if (word.equals("lemon")) {
                    polygon(sun,64,85,86,61,161,58,178,83,156,108,85,111);
                } else {
                    oval(word.equals("plum") ? new Color(0x9973a4) : rose,78,54,84,77);
                    if (word.equals("peach")) line(117,76,123,107);
                }
                if (!word.equals("lemon")) {
                    line(120,57,129,30);
                    oval(leaf,129,34,29,12);
                }
            }
            case "tray" -> {
                polygon(wood,56,56,190,56,208,109,32,109);
                polygon(cream,65,66,181,66,191,98,47,98);
            }
            case "spoon" -> {
                line(89,92,168,130);
                oval(water,56,48,65,53);
            }
            case "bowl" -> {
                fill(new Arc2D.Double(53,40,134,87,180,180,Arc2D.CHORD),water);
                oval(cream,53,68,134,28);
            }
            case "plate" -> { oval(water,32,53,176,70); oval(cream,53,68,134,37); }
            case "jar" -> {
                box(water,80,51,80,81);
                box(wood,83,39,74,20);
                box(cream,90,78,60,25);
            }
            case "cup" -> {
                oval(sun,145,66,40,35);
                oval(cream,152,74,23,18);
                box(sun,65,59,92,66);
                oval(cream,65,49,92,22);
            }
            default -> { // Generic missing image.
                box(cream,52,37,136,96);
                oval(sun,134,51,24,24);
                polygon(leaf,59,123,95,76,122,107,139,89,180,123);
            }
        }
    }

    public static void main(String[] args) throws Exception {
        for (String row : Files.readAllLines(Path.of(args[0]))) {
            String[] fields = row.split("\t", -1);
            Path dest = Path.of(fields[1]);
            BufferedImage img;
            if (fields[0].equals("portrait")) {
                BufferedImage atlas = ImageIO.read(Path.of(fields[2]).toFile());
                img = atlas.getSubimage(Integer.parseInt(fields[3]), Integer.parseInt(fields[4]),
                    Integer.parseInt(fields[5]), Integer.parseInt(fields[6]));
            } else {
                img = new BufferedImage(240,168,BufferedImage.TYPE_INT_ARGB);
                Graphics2D g = img.createGraphics();
                new TextbookArtwork(g).draw(fields[2]);
                g.dispose();
            }
            ImageIO.write(img, "png", dest.toFile());
        }
    }
}
