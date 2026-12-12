using System.Text.Json;

namespace FotoLab;

internal static class SceneValidation
{
    public static bool IsValid(JsonElement scene, int sourceWidth, int sourceHeight)
    {
        if (scene.ValueKind != JsonValueKind.Object || scene.GetRawText().Length > 9_000_000
            || !scene.TryGetProperty("crop", out var crop) || crop.ValueKind != JsonValueKind.Object
            || !Integer(crop, "w", 1, 2048) || !Integer(crop, "h", 1, 2048)
            || !Integer(crop, "x", 0, 2047) || !Integer(crop, "y", 0, 2047)
            || crop.GetProperty("x").GetInt32() + crop.GetProperty("w").GetInt32() > sourceWidth
            || crop.GetProperty("y").GetInt32() + crop.GetProperty("h").GetInt32() > sourceHeight
            || !Integer(scene, "turn", 0, 3) || !Boolean(scene, "flip")
            || !Integer(scene, "brightness", 0, 200) || !Integer(scene, "contrast", 0, 200)
            || !Integer(scene, "saturation", 0, 200) || !scene.TryGetProperty("layers", out var layers)
            || layers.ValueKind != JsonValueKind.Array || layers.GetArrayLength() > 100)
        {
            return false;
        }

        var ids = new HashSet<string>();
        var photoCount = 0;
        var photoBytes = 0;
        foreach (var layer in layers.EnumerateArray())
        {
            if (layer.ValueKind != JsonValueKind.Object || !Text(layer, "id", 64) || !ids.Add(layer.GetProperty("id").GetString()!)
                || !Text(layer, "name", 160) || !Boolean(layer, "visible") || !Text(layer, "color", 7)
                || !Integer(layer, "size", 1, 160) || !Integer(layer, "opacity", 0, 100)
                || !Point(layer) || !Text(layer, "kind", 5))
                return false;

            var color = layer.GetProperty("color").GetString()!;
            if (color.Length != 7 || color[0] != '#' || !color.Skip(1).All(Uri.IsHexDigit)) return false;
            switch (layer.GetProperty("kind").GetString())
            {
                case "photo" when Integer(layer, "width", 1, 2048) && Text(layer, "source", 6_000_000):
                    var source = layer.GetProperty("source").GetString()!;
                    photoBytes += source.Length;
                    if (++photoCount > 12 || photoBytes > 6_000_000 || !ImageValidation.Read(source, 6_000_000, 1024, out _)) return false;
                    break;
                case "text" when Text(layer, "text", 160):
                    break;
                case "brush" when layer.TryGetProperty("points", out var points) && points.ValueKind == JsonValueKind.Array
                    && points.GetArrayLength() is > 0 and <= 6000 && points.EnumerateArray().All(Point):
                    break;
                default:
                    return false;
            }
        }
        return true;
    }

    private static bool Point(JsonElement point) => point.ValueKind == JsonValueKind.Object
        && Integer(point, "x", -1_000_000, 1_000_000) && Integer(point, "y", -1_000_000, 1_000_000);
    private static bool Integer(JsonElement obj, string key, int min, int max) => obj.TryGetProperty(key, out var p)
        && p.ValueKind == JsonValueKind.Number && p.TryGetInt32(out var n) && n >= min && n <= max;
    private static bool Boolean(JsonElement obj, string key) => obj.TryGetProperty(key, out var p)
        && p.ValueKind is JsonValueKind.True or JsonValueKind.False;
    private static bool Text(JsonElement obj, string key, int max) => obj.TryGetProperty(key, out var p)
        && p.ValueKind == JsonValueKind.String && p.GetString() is { Length: > 0 } value && value.Length <= max && !string.IsNullOrWhiteSpace(value);
}
