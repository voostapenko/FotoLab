using Microsoft.EntityFrameworkCore;

namespace FotoLab;

public sealed class StudioDb(DbContextOptions<StudioDb> options) : DbContext(options)
{
    public DbSet<Member> Members => Set<Member>();
    public DbSet<PhotoProject> Projects => Set<PhotoProject>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<Member>().HasIndex(x => x.Email).IsUnique();
        model.Entity<Member>().Property(x => x.PasswordHash).IsConcurrencyToken();
        model.Entity<Member>().Property(x => x.Email).IsConcurrencyToken();
        model.Entity<MemberProfile>().ToTable("MemberProfiles").HasKey(x => x.MemberId);
        model.Entity<Member>().HasOne(x => x.Profile).WithOne().HasForeignKey<MemberProfile>(x => x.MemberId);
        model.Entity<PhotoProject>().HasIndex(x => new { x.MemberId, x.Updated });
        model.Entity<PhotoProject>().HasOne<Member>().WithMany().HasForeignKey(x => x.MemberId);
        model.Entity<PhotoProject>().Property(x => x.Version).IsConcurrencyToken();
    }
}

public sealed class Member
{
    public int Id { get; set; }
    public required string Email { get; set; }
    public required string PasswordHash { get; set; }
    public MemberProfile Profile { get; set; } = null!;
}

public sealed class MemberProfile
{
    public int MemberId { get; set; }
    public string DisplayName { get; set; } = "";
    public string ExportFormat { get; set; } = "png";
    public string SessionStamp { get; set; } = "";
}

public sealed class PhotoProject
{
    public Guid Id { get; set; }
    public int MemberId { get; set; }
    public required string Name { get; set; }
    public required string Source { get; set; }
    public required string Scene { get; set; }
    public required string Preview { get; set; }
    public long Updated { get; set; }
    public int Version { get; set; }
}
