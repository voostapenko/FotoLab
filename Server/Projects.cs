using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Data.Sqlite;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace FotoLab;

public sealed record ProjectInput(string? Name, string? Source, JsonElement Scene, string? Preview, int Version, Guid? CreationId = null);

public static class Projects
{
    public static void MapProjects(this WebApplication app)
    {
        var group = app.MapGroup("/api/projects").RequireAuthorization();
        group.MapGet("/", (StudioDb db, ClaimsPrincipal user) => db.Projects.AsNoTracking()
            .Where(x => x.MemberId == Owner(user)).OrderByDescending(x => x.Updated)
            .Select(x => new { x.Id, x.Name, x.Updated, x.Preview, x.Version }).ToListAsync());

        group.MapGet("/{id:guid}", async (Guid id, ClaimsPrincipal user, StudioDb db) =>
        {
            var p = await Owned(db, user, id);
            return p is null ? Results.NotFound() : Results.Ok(new { p.Id, p.Name, p.Version, p.Source,
                scene = JsonSerializer.Deserialize<JsonElement>(p.Scene) });
        });

        group.MapPost("/", async (ProjectInput input, StudioDb db, ClaimsPrincipal user) =>
        {
            if (ValidationError(input, input.Source) is { } message)
                return Results.BadRequest(new { error = message });
            var owner = Owner(user);
            // Scope the client's creation token to this account. The existing primary key
            // makes simultaneous retries atomic, including in pre-upgrade databases.
            var id = input.CreationId is Guid key
                ? new Guid(SHA256.HashData(Encoding.UTF8.GetBytes($"FotoLab/create/{owner}/{key:D}")).AsSpan(0, 16))
                : Guid.NewGuid();
            var p = new PhotoProject { Id = id, MemberId = owner, Source = input.Source!,
                Name = input.Name!.Trim(), Preview = input.Preview!, Scene = input.Scene.GetRawText(), Version = 1,
                Updated = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
            db.Projects.Add(p);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (input.CreationId.HasValue &&
                ex.InnerException is SqliteException { SqliteExtendedErrorCode: 1555 })
            {
                var saved = await db.Projects.AsNoTracking().SingleAsync(x => x.Id == id && x.MemberId == owner);
                bool matches = saved.Name == p.Name && saved.Scene == p.Scene && saved.Source == p.Source;
                return Results.Ok(new { saved.Id, saved.Version, matches });
            }
            return Results.Created($"/api/projects/{p.Id}", new { p.Id, p.Version });
        });

        group.MapPut("/{id:guid}", async (Guid id, ProjectInput input, StudioDb db, ClaimsPrincipal user) =>
        {
            var p = await Owned(db, user, id);
            if (p is null) return Results.NotFound();
            if (p.Version != input.Version) return Conflict();
            if (ValidationError(input, p.Source) is { } message)
                return Results.BadRequest(new { error = message });
            p.Version++;
            p.Name = input.Name!.Trim();
            p.Preview = input.Preview!;
            p.Scene = input.Scene.GetRawText();
            p.Updated = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Conflict(); }
            return Results.Ok(new { p.Id, p.Version });
        });

        group.MapDelete("/{id:guid}", async (Guid id, int version, StudioDb db, ClaimsPrincipal user) =>
        {
            var p = await Owned(db, user, id);
            if (p is null) return Results.NotFound();
            if (p.Version != version) return Conflict();
            db.Projects.Remove(p);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Conflict(); }
            return Results.NoContent();
        });
    }

    private static int Owner(ClaimsPrincipal user) => int.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!);
    private static Task<PhotoProject?> Owned(StudioDb db, ClaimsPrincipal user, Guid id) =>
        db.Projects.SingleOrDefaultAsync(x => x.Id == id && x.MemberId == Owner(user));

    private static IResult Conflict() => Results.Conflict(new { error = "Версія змінилась. Збережіть копію або відкрийте проєкт знову." });
    private static string? ValidationError(ProjectInput input, string? source)
    {
        if (input.Name?.Trim() is not { Length: > 0 and <= 100 })
            return "Назва має містити від 1 до 100 символів.";
        if (!ImageValidation.Read(source, 24_000_000, 2048, out var dimensions))
            return "Невдале декодування основного фото або перевищено його розмір.";
        if (!ImageValidation.Read(input.Preview, 160_000, 220, out _))
            return "Некоректне зображення мініатюри.";
        if (!SceneValidation.IsValid(input.Scene, dimensions.Width, dimensions.Height))
            return "Перевірте межі кадру, вміст і параметри шарів.";
        return null;
    }
}
