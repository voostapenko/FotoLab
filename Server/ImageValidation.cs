using SkiaSharp;

namespace FotoLab;

internal static class ImageValidation
{
    public static bool Read(string? url, int maxLength, int maxSide, out SKSizeI size)
    {
        size = default;
        if (url is null || url.Length > maxLength) return false;
        const string jpeg = "data:image/jpeg;base64,";
        const string png = "data:image/png;base64,";
        var isJpeg = url.StartsWith(jpeg, StringComparison.Ordinal);
        if (!isJpeg && !url.StartsWith(png, StringComparison.Ordinal)) return false;
        var payload = url.AsSpan(isJpeg ? jpeg.Length : png.Length);
        if (payload.IsEmpty || payload.Length % 4 != 0) return false;
        var bytes = new byte[payload.Length / 4 * 3];
        if (!Convert.TryFromBase64Chars(payload, bytes, out var count)) return false;
        ReadOnlySpan<byte> tail = isJpeg ? [0xff, 0xd9] : [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];
        if (!bytes.AsSpan(0, count).EndsWith(tail)) return false;
        using var stream = new MemoryStream(bytes, 0, count, writable: false);
        using var codec = SKCodec.Create(stream);
        if (codec is null || codec.EncodedFormat != (isJpeg ? SKEncodedImageFormat.Jpeg : SKEncodedImageFormat.Png))
            return false;
        size = codec.Info.Size;
        if (size.Width < 1 || size.Height < 1 || size.Width > maxSide || size.Height > maxSide) return false;
        var info = new SKImageInfo(size.Width, size.Height, SKColorType.Rgba8888, SKAlphaType.Premul);
        using var pixels = new SKBitmap(info);
        return codec.GetPixels(info, pixels.GetPixels()) == SKCodecResult.Success;
    }
}
