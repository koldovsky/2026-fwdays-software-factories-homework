using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Factory.Module.Workflow.Persistence.Migrations
{
    /// <inheritdoc />
    internal partial class BuildPlan : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "plan",
                schema: "workflow",
                table: "agent_tasks",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "plan_key",
                schema: "workflow",
                table: "agent_tasks",
                type: "text",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_agent_tasks_project_id_plan_key",
                schema: "workflow",
                table: "agent_tasks",
                columns: new[] { "project_id", "plan_key" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_agent_tasks_project_id_plan_key",
                schema: "workflow",
                table: "agent_tasks");

            migrationBuilder.DropColumn(
                name: "plan",
                schema: "workflow",
                table: "agent_tasks");

            migrationBuilder.DropColumn(
                name: "plan_key",
                schema: "workflow",
                table: "agent_tasks");
        }
    }
}
