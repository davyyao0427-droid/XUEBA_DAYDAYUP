// Compare the actual Compose Canvas framebuffer against each possible source animation frame.
import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import javax.imageio.ImageIO;

class F02RenderedActors {
    private static double match(BufferedImage screenshot, BufferedImage atlas, int[] rect, int[] bounds) {
        int width = bounds[2] - bounds[0], height = bounds[3] - bounds[1];
        double scale = Math.min(width / (double)rect[2], height / (double)rect[3]);
        int left = bounds[0] + (int)Math.round((width - rect[2] * scale) / 2);
        int top = bounds[1] + (int)Math.round((height - rect[3] * scale) / 2);
        int correct = 0, opaque = 0;
        for (int y = 0; y < rect[3]; y++) {
            for (int x = 0; x < rect[2]; x++) {
                int expected = atlas.getRGB(rect[0] + x, rect[1] + y);
                if ((expected >>> 24) != 255) continue;
                int sx = left + (int)((x + 0.5) * scale), sy = top + (int)((y + 0.5) * scale);
                if (sx < 0 || sy < 0 || sx >= screenshot.getWidth() || sy >= screenshot.getHeight()) continue;
                opaque++;
                int actual = screenshot.getRGB(sx, sy);
                if (close(actual, expected, 0) && close(actual, expected, 8) && close(actual, expected, 16)) correct++;
            }
        }
        return opaque < 20 ? 0 : correct / (double)opaque;
    }

    private static boolean close(int a, int b, int shift) {
        return Math.abs(((a >>> shift) & 255) - ((b >>> shift) & 255)) <= 6;
    }

    public static void main(String[] args) throws Exception {
        BufferedImage screenshot = ImageIO.read(Path.of(args[0]).toFile());
        Path actors = Path.of(args[1]);
        for (int i=2; i<args.length; i+=6) {
            Path sprite = actors.resolve(args[i]);
            String motion = args[i+1];
            int[] bounds = new int[4];
            for (int j=0; j<4; j++) bounds[j] = Integer.parseInt(args[i+j+2]);
            BufferedImage atlas = ImageIO.read(sprite.resolve("atlas.png").toFile());
            double score = 0;
            for (String line : Files.readAllLines(sprite.resolve("frames.tsv"))) {
                String[] frame = line.split("\t");
                if (!frame[0].equals(motion)) continue;
                int[] rect = new int[4];
                for (int j=0; j<4; j++) rect[j] = Integer.parseInt(frame[j+2]);
                score = Math.max(score, match(screenshot, atlas, rect, bounds));
            }
            System.out.printf("F02 rendered card %s %s matches %.1f%% opaque pixels%n", args[i], motion, score * 100);
            if (score < .7) throw new AssertionError("Wrong or missing sprite frame for card " + args[i]);
        }
    }
}
